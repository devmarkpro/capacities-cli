import {
  type CreateObjectMarkdownBody,
  createObjectMarkdownBodySchema,
  getObjectMarkdownParamsSchema,
  objectMarkdownResponseSchema,
  type UpdateObjectMarkdownBody,
  updateObjectMarkdownBodySchema,
} from "@capacities/api";
import { z } from "zod";
import { API_ROUTES } from "../../api/routes";
import { type AnyCommandDefinition, defineCommand, type RawCommandInput } from "../../cli/command";
import { CliError } from "../../core/errors";
import { identifier, mergeBody, readFileOrStdin } from "../../core/input";
import {
  API_ENVIRONMENT,
  attachChangedFlag,
  createApiClient,
  mutatedObjectOutputSchema,
  renderObjectText,
  structureIdentifierSchema,
  uuidIdentifierSchema,
} from "./shared";

const objectMarkdownGetInputSchema = z.object({
  id: identifier(getObjectMarkdownParamsSchema.shape.id),
});

const objectMarkdownCreateInputSchema = createObjectMarkdownBodySchema.extend({
  structureId: structureIdentifierSchema,
});

const objectMarkdownUpdateInputSchema = updateObjectMarkdownBodySchema.extend({
  id: uuidIdentifierSchema,
});

function hasFlag(raw: RawCommandInput, key: string): boolean {
  return Object.hasOwn(raw.flags, key) && raw.flags[key] !== undefined;
}

/**
 * Resolves Markdown mutation inputs across `--data`, literal `--markdown`, and `--file <path|->`.
 * Checks flag conflicts and double-stdin collisions before touching the filesystem or stdin.
 */
async function normalizeMarkdownMutationInput(
  raw: RawCommandInput,
  options: { readonly topLevelFlagKeys: readonly string[] },
): Promise<Record<string, unknown>> {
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

  const topLevelFlags: Record<string, unknown> = { ...raw.args };
  for (const key of options.topLevelFlagKeys) {
    if (hasFlag(raw, key)) {
      topLevelFlags[key] = raw.flags[key];
    }
  }

  const base =
    raw.readData !== undefined
      ? mergeBody(await raw.readData(), topLevelFlags)
      : { ...raw.defaults, ...topLevelFlags };

  if (hasFileFlag && typeof raw.flags.file === "string") {
    if (Object.hasOwn(base, "markdown")) {
      throw new CliError(
        "usage_error",
        'The "markdown" field is set both by --file and by --data.',
        {
          hint: 'Set "markdown" in one place only.',
          details: { field: "markdown" },
        },
      );
    }
    base.markdown = await readFileOrStdin(
      raw.flags.file,
      raw.runtime.stdin,
      raw.runtime.readFile,
      "--file",
    );
  }

  return base;
}

export const objectMarkdownGetCommand = defineCommand({
  path: ["object", "markdown", "get"],
  summary: "Export a Capacities object as Markdown.",
  description:
    "Use this command to export a single object as Markdown via GET /object/markdown. Returns JSON with id, structureId, and markdown by default, or prints raw sanitized Markdown directly in --pretty mode.",
  effect: "read",
  idempotent: true,
  arguments: [
    {
      syntax: "<id>",
      name: "id",
      description: "UUID of the object to export as Markdown.",
      required: true,
    },
  ],
  examples: [
    {
      command: "capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --json",
      description: "Return id, structureId, and markdown as JSON.",
    },
    {
      command: "capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --pretty",
      description: "Print the raw sanitized Markdown document cleanly.",
    },
    {
      command:
        "capacities object markdown get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --fields id,markdown",
      description: "Return only the id and markdown fields.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: objectMarkdownGetInputSchema,
  output: objectMarkdownResponseSchema,
  renderText(data) {
    const parsed = objectMarkdownResponseSchema.safeParse(data);
    if (!parsed.success) {
      return JSON.stringify(data, null, 2);
    }
    return parsed.data.markdown;
  },
  async run(input, context) {
    const client = await createApiClient(context, { allowDryRunWithoutToken: false });
    return client.callRoute(API_ROUTES.objectMarkdownGet, {
      query: { id: input.id },
    });
  },
});

export const objectMarkdownCreateCommand = defineCommand({
  path: ["object", "markdown", "create"],
  summary: "Create a new object from Markdown.",
  description:
    "Use this command to create a new object via POST /object/markdown. Pass a JSON payload with --data or combine --structure-id with literal --markdown text or --file (<path> or - for stdin).",
  effect: "write",
  idempotent: false,
  acceptsData: true,
  options: [
    {
      flags: "--structure-id <id>",
      name: "structureId",
      description: "Structure ID (UUID for custom types, or a built-in ID such as RootPage).",
      type: "string",
    },
    {
      flags: "--markdown <text>",
      name: "markdown",
      description: "Literal Markdown content for the new object.",
      type: "string",
    },
    {
      flags: "--file <path>",
      name: "file",
      description: "Read UTF-8 Markdown content from a file path, or - for standard input.",
      type: "string",
    },
  ],
  normalizeInput: (raw) =>
    normalizeMarkdownMutationInput(raw, {
      topLevelFlagKeys: ["structureId", "markdown"],
    }),
  examples: [
    {
      command:
        'capacities object markdown create --structure-id RootPage --markdown "# Meeting Notes"',
      description: "Create an object from inline Markdown text.",
    },
    {
      command: "capacities object markdown create --structure-id RootPage --file note.md",
      description: "Create an object from a Markdown file.",
    },
    {
      command:
        'capacities object markdown create --data \'{"structureId":"RootPage","markdown":"# New note"}\'',
      description: "Create an object with a raw JSON request body.",
    },
    {
      command:
        'capacities object markdown create --structure-id RootPage --markdown "# Preview" --dry-run',
      description: "Validate input and preview the POST /object/markdown request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: objectMarkdownCreateInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Created object");
  },
  async run(input, context) {
    const body: CreateObjectMarkdownBody = {
      structureId: input.structureId,
      markdown: input.markdown,
    };

    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    const created = await client.callRoute(API_ROUTES.objectMarkdownCreate, { body });
    return attachChangedFlag(created);
  },
});

export const objectMarkdownUpdateCommand = defineCommand({
  path: ["object", "markdown", "update"],
  summary: "Update writable object properties from Markdown YAML frontmatter.",
  description:
    "Use this command to update writable properties on an existing object via PATCH /object/markdown using YAML frontmatter. Body content after the frontmatter is ignored. On a whiteboard, only title and tags are updated. Pass a JSON payload with --data or provide frontmatter via literal --markdown or --file (<path> or - for stdin).",
  effect: "write",
  idempotent: true,
  acceptsData: true,
  arguments: [
    {
      syntax: "<id>",
      name: "id",
      description: "UUID of the object to update.",
      required: true,
    },
  ],
  options: [
    {
      flags: "--markdown <text>",
      name: "markdown",
      description:
        "Literal Markdown with YAML frontmatter for properties to update (body after frontmatter is ignored).",
      type: "string",
    },
    {
      flags: "--file <path>",
      name: "file",
      description:
        "Read UTF-8 Markdown with YAML frontmatter from a file path, or - for standard input.",
      type: "string",
    },
  ],
  normalizeInput: (raw) =>
    normalizeMarkdownMutationInput(raw, {
      topLevelFlagKeys: ["markdown"],
    }),
  examples: [
    {
      command:
        "capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown $'---\\ndescription: Updated\\n---\\n'",
      description: "Update object properties from inline YAML frontmatter.",
    },
    {
      command:
        "capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --file frontmatter.md",
      description: "Update object properties from a Markdown file.",
    },
    {
      command:
        "capacities object markdown update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --markdown $'---\\ndescription: Preview\\n---' --dry-run",
      description: "Validate input and preview the PATCH /object/markdown request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: objectMarkdownUpdateInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Updated object");
  },
  async run(input, context) {
    const body: UpdateObjectMarkdownBody = {
      id: input.id,
      markdown: input.markdown,
    };

    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    const updated = await client.callRoute(API_ROUTES.objectMarkdownUpdate, { body });
    return attachChangedFlag(updated);
  },
});

export const OBJECT_MARKDOWN_COMMANDS: readonly AnyCommandDefinition[] = [
  objectMarkdownGetCommand,
  objectMarkdownCreateCommand,
  objectMarkdownUpdateCommand,
];
