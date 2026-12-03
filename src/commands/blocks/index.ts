import {
  type AppendBlocksPosition,
  type AppendBlocksRequest,
  appendBlocksPositionAfterBlockSchema,
  appendBlocksPositionEndSchema,
  appendBlocksPositionStartSchema,
  appendBlocksRequestSchema,
  deleteBlockParamsSchema,
  type PatchBlockRequest,
  patchBlockRequestSchema,
  type SaveToDailyNoteBody,
  saveToDailyNoteBodySchema,
  type WritableApiBlock,
} from "@capacities/api";
import { z } from "zod";
import { API_ROUTES } from "../../api/routes";
import { type AnyCommandDefinition, defineCommand, type RawCommandInput } from "../../cli/command";
import { CliError } from "../../core/errors";
import { identifier, mergeBody, readFileOrStdin } from "../../core/input";
import { formatFields } from "../../core/style";
import {
  API_ENVIRONMENT,
  attachChangedFlag,
  createApiClient,
  mutatedObjectOutputSchema,
  renderObjectText,
  uuidIdentifierSchema,
} from "../object/shared";

const blockIdentifierSchema = identifier(z.string().min(1));

const hardenedAppendBlocksPositionSchema = z.discriminatedUnion("type", [
  appendBlocksPositionEndSchema,
  appendBlocksPositionStartSchema,
  appendBlocksPositionAfterBlockSchema.extend({
    after_block: z.object({
      id: blockIdentifierSchema,
    }),
  }),
]);

const blocksAppendInputSchema = z
  .object({
    id: uuidIdentifierSchema,
    propertyId: blockIdentifierSchema.optional(),
    parentBlockId: blockIdentifierSchema.optional(),
    position: hardenedAppendBlocksPositionSchema.optional(),
    blocks: appendBlocksRequestSchema.shape.blocks,
    markdown: appendBlocksRequestSchema.shape.markdown,
  })
  .superRefine((data, ctx) => {
    const hasBlocks = data.blocks !== undefined;
    const hasMarkdown = data.markdown !== undefined;
    if (hasBlocks === hasMarkdown) {
      ctx.addIssue({
        code: "custom",
        message: "Provide exactly one of `blocks` or `markdown`.",
      });
    }
  });

const blocksUpdateInputSchema = patchBlockRequestSchema.extend({
  id: uuidIdentifierSchema,
  blockId: blockIdentifierSchema,
  propertyId: blockIdentifierSchema.optional(),
});

const blocksDeleteInputSchema = z.object({
  objectId: identifier(deleteBlockParamsSchema.shape.objectId),
  blockId: identifier(deleteBlockParamsSchema.shape.blockId),
});

const dailyNoteAppendOutputSchema = z.object({
  changed: z.boolean(),
  queued: z.boolean(),
  date: z.string().nullable(),
  noTimeStamp: z.boolean(),
});

function hasFlag(raw: RawCommandInput, key: string): boolean {
  return Object.hasOwn(raw.flags, key) && raw.flags[key] !== undefined;
}

function assertMarkdownAndFilePreconditions(raw: RawCommandInput): {
  readonly hasFileFlag: boolean;
} {
  const hasMarkdownFlag = hasFlag(raw, "markdown");
  const hasFileFlag = hasFlag(raw, "file");

  if (hasMarkdownFlag && hasFileFlag) {
    throw new CliError("usage_error", "Cannot specify both --markdown and --file.", {
      hint: "Provide Markdown content with either --markdown or --file, not both.",
      details: { field: "markdown" },
    });
  }

  if (hasFileFlag && raw.dataSource === "-" && raw.flags.file === "-") {
    throw new CliError(
      "usage_error",
      'Cannot read both --data and --file from standard input ("-").',
      {
        hint: "Pass one input as a file path or inline value so only one option reads standard input.",
        details: { option: "--file" },
      },
    );
  }

  return { hasFileFlag };
}

async function applyMarkdownFileFlag(
  base: Record<string, unknown>,
  raw: RawCommandInput,
  hasFileFlag: boolean,
): Promise<Record<string, unknown>> {
  if (!hasFileFlag || typeof raw.flags.file !== "string") {
    return base;
  }
  if (Object.hasOwn(base, "markdown")) {
    throw new CliError("usage_error", 'The "markdown" field is set both by --file and by --data.', {
      hint: 'Set "markdown" in one place only.',
      details: { field: "markdown" },
    });
  }
  if (base.blocks !== undefined) {
    const message = "Provide exactly one of `blocks` or `markdown`.";
    throw new CliError("invalid_input", `Invalid input: ${message}`, {
      hint: "Fix the listed fields. `capacities schema <command>` shows the expected input.",
      details: { issues: [{ path: "", message }] },
    });
  }
  base.markdown = await readFileOrStdin(
    raw.flags.file,
    raw.runtime.stdin,
    raw.runtime.readFile,
    "--file",
  );
  return base;
}

function resolvePositionFlag(raw: RawCommandInput): AppendBlocksPosition | undefined {
  const positionFlag = hasFlag(raw, "position") ? raw.flags.position : undefined;
  const afterBlockFlag = hasFlag(raw, "afterBlock") ? raw.flags.afterBlock : undefined;

  if (
    positionFlag !== undefined &&
    positionFlag !== "start" &&
    positionFlag !== "end" &&
    positionFlag !== "after_block"
  ) {
    const message = 'Invalid option: expected one of "start"|"end"|"after_block".';
    throw new CliError("invalid_input", `Invalid input: position: ${message}`, {
      hint: "Use --position start, --position end, or --position after_block with --after-block <blockId>.",
      details: { issues: [{ path: "position", message }] },
    });
  }

  if ((positionFlag === "start" || positionFlag === "end") && afterBlockFlag !== undefined) {
    throw new CliError(
      "usage_error",
      `Cannot combine --position "${positionFlag}" with --after-block.`,
      {
        hint: "Use --after-block alone (or with --position after_block), or omit --after-block for start/end.",
        details: { field: "position" },
      },
    );
  }

  if (positionFlag === "after_block" && afterBlockFlag === undefined) {
    throw new CliError("usage_error", "--position after_block requires --after-block <blockId>.", {
      hint: "Pass --after-block <blockId> to specify the sibling block to insert after.",
      details: { field: "position" },
    });
  }

  if (afterBlockFlag !== undefined) {
    return { type: "after_block", after_block: { id: String(afterBlockFlag) } };
  }
  if (positionFlag === "start" || positionFlag === "end") {
    return { type: positionFlag };
  }
  return undefined;
}

async function normalizeBlocksAppendInput(raw: RawCommandInput): Promise<Record<string, unknown>> {
  const { hasFileFlag } = assertMarkdownAndFilePreconditions(raw);
  const flagPosition = resolvePositionFlag(raw);

  const topLevelFlags: Record<string, unknown> = { ...raw.args };
  for (const key of ["propertyId", "parentBlockId", "markdown"] as const) {
    if (hasFlag(raw, key)) {
      topLevelFlags[key] = raw.flags[key];
    }
  }
  if (flagPosition !== undefined) {
    topLevelFlags.position = flagPosition;
  }

  const base =
    raw.readData !== undefined
      ? mergeBody(await raw.readData(), topLevelFlags)
      : { ...topLevelFlags };

  return applyMarkdownFileFlag(base, raw, hasFileFlag);
}

async function normalizeDailyNoteAppendInput(
  raw: RawCommandInput,
): Promise<Record<string, unknown>> {
  const { hasFileFlag } = assertMarkdownAndFilePreconditions(raw);

  const topLevelFlags: Record<string, unknown> = {};
  for (const key of ["date", "markdown"] as const) {
    if (hasFlag(raw, key)) {
      topLevelFlags[key] = raw.flags[key];
    }
  }
  // Commander maps `--no-timestamp` to `timestamp: false` on explicit CLI invocation.
  if (Object.hasOwn(raw.flags, "noTimeStamp") && raw.flags.noTimeStamp === false) {
    topLevelFlags.noTimeStamp = true;
  }

  const base =
    raw.readData !== undefined
      ? mergeBody(await raw.readData(), topLevelFlags)
      : { ...topLevelFlags };

  return applyMarkdownFileFlag(base, raw, hasFileFlag);
}

async function normalizeBlocksUpdateInput(raw: RawCommandInput): Promise<Record<string, unknown>> {
  const topLevelFlags: Record<string, unknown> = { ...raw.args };
  if (hasFlag(raw, "propertyId")) {
    topLevelFlags.propertyId = raw.flags.propertyId;
  }

  const base =
    raw.readData !== undefined
      ? mergeBody(await raw.readData(), topLevelFlags)
      : { ...topLevelFlags };

  if (hasFlag(raw, "text") && typeof raw.flags.text === "string") {
    if (Object.hasOwn(base, "block")) {
      throw new CliError("usage_error", 'The "block" field is set both by --text and by --data.', {
        hint: 'Set "block" in one place only.',
        details: { field: "block" },
      });
    }
    const textBlock: WritableApiBlock = {
      type: "TextBlock",
      tokens: [{ type: "TextToken", text: raw.flags.text, style: {} }],
      hierarchy: { key: "Base", val: 0 },
    };
    base.block = textBlock;
  }

  return base;
}

export const blocksAppendCommand = defineCommand({
  path: ["blocks", "append"],
  summary: "Append blocks or Markdown to an existing object.",
  description:
    "Use this command to append content to an object via POST /blocks/append as either structured blocks or Markdown (provide exactly one of blocks or markdown). Supports positioning (--position start|end|after_block, --after-block), nesting (--parent-block-id), property targeting (--property-id), literal --markdown, --file (<path> or - for stdin), and --data <inline|@file|->. On a whiteboard, the content becomes one new card on the canvas, and propertyId, parentBlockId, and after_block are not supported.",
  effect: "write",
  idempotent: false,
  acceptsData: true,
  arguments: [
    {
      syntax: "[id]",
      name: "id",
      description: "UUID of the object to append content to (required unless provided in --data).",
      required: false,
    },
  ],
  options: [
    {
      flags: "--property-id <id>",
      name: "propertyId",
      description: "Property definition ID for the target block field.",
      type: "string",
    },
    {
      flags: "--parent-block-id <id>",
      name: "parentBlockId",
      description: "Parent block ID when nesting under start or end.",
      type: "string",
    },
    {
      flags: "--position <position>",
      name: "position",
      description: "Insert position: start, end, or after_block (defaults to end).",
      type: "string",
    },
    {
      flags: "--after-block <blockId>",
      name: "afterBlock",
      description:
        "Sibling block ID to insert after (maps to position: { type: 'after_block', after_block: { id } }).",
      type: "string",
    },
    {
      flags: "--markdown <text>",
      name: "markdown",
      description:
        "Literal Markdown content to convert and append as blocks (mutually exclusive with blocks and --file).",
      type: "string",
    },
    {
      flags: "--file <path>",
      name: "file",
      description:
        "Read UTF-8 Markdown content from a file path, or - for standard input (mutually exclusive with blocks and --markdown).",
      type: "string",
    },
  ],
  normalizeInput: normalizeBlocksAppendInput,
  examples: [
    {
      command:
        'capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "New note paragraph"',
      description: "Append literal Markdown to the end of an object.",
    },
    {
      command:
        "capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --after-block 0742d198-776c-4329-8524-9f320908d425 --file note.md",
      description: "Append Markdown from a file immediately after a sibling block.",
    },
    {
      command:
        'capacities blocks append --data \'{"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","blocks":[{"type":"TextBlock","tokens":[{"type":"TextToken","text":"Hello","style":{}}],"hierarchy":{"key":"Base","val":0}}]}\'',
      description: "Append structured blocks using a raw JSON payload.",
    },
    {
      command:
        'capacities blocks append 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown "Preview" --dry-run',
      description: "Validate input and preview the POST /blocks/append request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: blocksAppendInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Appended blocks to object");
  },
  async run(input, context) {
    const body: AppendBlocksRequest = {
      id: input.id,
      ...(input.propertyId !== undefined && { propertyId: input.propertyId }),
      ...(input.parentBlockId !== undefined && { parentBlockId: input.parentBlockId }),
      ...(input.position !== undefined && { position: input.position }),
      ...(input.blocks !== undefined && { blocks: input.blocks }),
      ...(input.markdown !== undefined && { markdown: input.markdown }),
    };

    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    const updated = await client.callRoute(API_ROUTES.blocksAppend, { body });
    return attachChangedFlag(updated);
  },
});

export const blocksDailyNoteAppendCommand = defineCommand({
  path: ["blocks", "daily-note-append"],
  summary: "Append blocks or Markdown to a daily note (processed asynchronously).",
  description:
    "Use this command to append content to a daily note via POST /blocks/daily-note/append as either structured blocks or Markdown (provide exactly one of blocks or markdown). Capacities processes daily note appends asynchronously and responds with an empty 200 OK.",
  effect: "write",
  idempotent: false,
  acceptsData: true,
  options: [
    {
      flags: "--date <iso8601>",
      name: "date",
      description: "Daily note day (ISO 8601, UTC midnight). Defaults to today.",
      type: "string",
    },
    {
      flags: "--no-timestamp",
      name: "timestamp",
      field: "noTimeStamp",
      description: "Omit the timestamp heading block (maps to noTimeStamp: true).",
      type: "boolean",
    },
    {
      flags: "--markdown <text>",
      name: "markdown",
      description:
        "Literal Markdown content to append to the daily note (mutually exclusive with blocks and --file).",
      type: "string",
    },
    {
      flags: "--file <path>",
      name: "file",
      description:
        "Read UTF-8 Markdown content from a file path, or - for standard input (mutually exclusive with blocks and --markdown).",
      type: "string",
    },
  ],
  normalizeInput: normalizeDailyNoteAppendInput,
  examples: [
    {
      command: 'capacities blocks daily-note-append --markdown "Daily standup notes"',
      description: "Append Markdown to today's daily note.",
    },
    {
      command:
        "capacities blocks daily-note-append --date 2026-04-01T00:00:00.000Z --no-timestamp --file daily.md",
      description: "Append Markdown from a file to a specific daily note without a timestamp.",
    },
    {
      command:
        'capacities blocks daily-note-append --data \'{"blocks":[{"type":"TextBlock","tokens":[{"type":"TextToken","text":"My note","style":{}}],"hierarchy":{"key":"Base","val":0}}]}\'',
      description: "Append structured blocks to today's daily note via --data.",
    },
    {
      command: 'capacities blocks daily-note-append --markdown "Preview" --no-timestamp --dry-run',
      description: "Validate input and preview the POST /blocks/daily-note/append request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: saveToDailyNoteBodySchema,
  output: dailyNoteAppendOutputSchema,
  renderText(data, style) {
    return formatFields(
      [
        ["Status", "Queued daily note append"],
        ["Date", data.date ?? "today (default)"],
        ["Timestamp", data.noTimeStamp ? "omitted" : "included"],
      ],
      style,
    );
  },
  async run(input, context) {
    const body: SaveToDailyNoteBody = {
      ...(input.date !== undefined && { date: input.date }),
      ...(input.noTimeStamp !== undefined && { noTimeStamp: input.noTimeStamp }),
      ...(input.blocks !== undefined && { blocks: input.blocks }),
      ...(input.markdown !== undefined && { markdown: input.markdown }),
    };

    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    await client.callRoute(API_ROUTES.blocksDailyNoteAppend, { body });
    return {
      changed: true,
      queued: true,
      date: input.date ?? null,
      noTimeStamp: input.noTimeStamp === true,
    };
  },
});

export const blocksUpdateCommand = defineCommand({
  path: ["blocks", "update"],
  summary: "Update a single block's content on an object.",
  description:
    "Use this command to replace a single block's content via PATCH /blocks/block. Pass a full WritableApiBlock via --data <inline|@file|-> or use --text for a plain TextBlock replacement.",
  effect: "write",
  idempotent: true,
  acceptsData: true,
  arguments: [
    {
      syntax: "[id]",
      name: "id",
      description: "UUID of the object containing the block (required unless provided in --data).",
      required: false,
    },
    {
      syntax: "[blockId]",
      name: "blockId",
      description: "ID of the block to update (required unless provided in --data).",
      required: false,
    },
  ],
  options: [
    {
      flags: "--property-id <id>",
      name: "propertyId",
      description: "Property definition ID that contains the block.",
      type: "string",
    },
    {
      flags: "--text <text>",
      name: "text",
      description:
        "Replace the block with a plain TextBlock containing this text (conflicts with block in --data).",
      type: "string",
    },
  ],
  normalizeInput: normalizeBlocksUpdateInput,
  examples: [
    {
      command:
        'capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --text "Updated paragraph"',
      description: "Replace a block with plain text using convenience flags.",
    },
    {
      command:
        'capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --data \'{"block":{"type":"CodeBlock","lang":"ts","text":"const x = 1;"}}\'',
      description: "Replace a block with any structured WritableApiBlock payload.",
    },
    {
      command:
        'capacities blocks update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --text "Preview" --dry-run',
      description: "Validate input and preview the PATCH /blocks/block request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: blocksUpdateInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Updated block in object");
  },
  async run(input, context) {
    const body: PatchBlockRequest = {
      id: input.id,
      blockId: input.blockId,
      ...(input.propertyId !== undefined && { propertyId: input.propertyId }),
      block: input.block,
    };

    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    const updated = await client.callRoute(API_ROUTES.blocksUpdate, { body });
    return attachChangedFlag(updated);
  },
});

export const blocksDeleteCommand = defineCommand({
  path: ["blocks", "delete"],
  summary: "Delete a single block (and its nested child blocks) from an object.",
  description:
    "Use this command to permanently remove a block and any nested child blocks via DELETE /block. Requires confirmation (pass --yes in non-interactive environments). Use --dry-run to preview the DELETE /block request offline.",
  effect: "destructive",
  idempotent: true,
  arguments: [
    {
      syntax: "<objectId>",
      name: "objectId",
      description: "UUID of the object containing the block.",
      required: true,
    },
    {
      syntax: "<blockId>",
      name: "blockId",
      description: "UUID of the block to delete (including nested child blocks).",
      required: true,
    },
  ],
  confirmPrompt: (input) =>
    `Delete block ${input.blockId} (and any nested child blocks) from object ${input.objectId}?`,
  examples: [
    {
      command:
        "capacities blocks delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --yes",
      description: "Delete a block without prompting.",
    },
    {
      command:
        "capacities blocks delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc 0742d198-776c-4329-8524-9f320908d425 --dry-run",
      description: "Preview the DELETE /block request offline without confirmation.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: blocksDeleteInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Deleted block from object");
  },
  async run(input, context) {
    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    const updated = await client.callRoute(API_ROUTES.blocksDelete, {
      query: { objectId: input.objectId, blockId: input.blockId },
    });
    return attachChangedFlag(updated);
  },
});

export const BLOCKS_COMMANDS: readonly AnyCommandDefinition[] = [
  blocksAppendCommand,
  blocksDailyNoteAppendCommand,
  blocksUpdateCommand,
  blocksDeleteCommand,
];
