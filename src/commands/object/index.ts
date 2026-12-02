import {
  type CreateObjectBody,
  type CreateObjectFromUrlBody,
  createObjectBodySchema,
  createObjectFromUrlBodySchema,
  type GetObjectResponse,
  getObjectResponseSchema,
  type PatchObjectBody,
  patchObjectBodySchema,
  publicApiStructureIdSchema,
} from "@capacities/api";
import { z } from "zod";
import { CapacitiesHttpClient, resolveApiBaseUrl } from "../../api/client";
import { API_ROUTES } from "../../api/routes";
import { requireToken } from "../../auth/token-store";
import {
  type AnyCommandDefinition,
  type CommandEnvironmentSpec,
  type CommandExecutionContext,
  defineCommand,
  type RawCommandInput,
} from "../../cli/command";
import { CliError } from "../../core/errors";
import { identifier, mergeBody } from "../../core/input";
import { formatFields, type Style } from "../../core/style";
import { CLI_VERSION } from "../../version";

const API_ENVIRONMENT: readonly CommandEnvironmentSpec[] = [
  {
    name: "CAPACITIES_API_TOKEN",
    description: "API token used for requests (takes precedence over the keychain).",
  },
  {
    name: "CAPACITIES_API_URL",
    description: "Optional HTTPS base URL override for the Capacities API.",
  },
];

const uuidIdentifierSchema = identifier(z.uuid());
const structureIdentifierSchema = identifier(publicApiStructureIdSchema);

const mutatedObjectOutputSchema = getObjectResponseSchema.extend({
  changed: z.boolean(),
});

const deleteObjectOutputSchema = z.object({
  changed: z.boolean(),
  id: z.uuid(),
  hardDelete: z.boolean(),
});

const objectGetInputSchema = z.object({
  id: uuidIdentifierSchema,
});

const objectCreateInputSchema = createObjectBodySchema.extend({
  structureId: structureIdentifierSchema,
  collections: z.array(uuidIdentifierSchema).optional(),
});

const objectUpdateInputSchema = z
  .object({
    id: uuidIdentifierSchema,
    collections: z.array(uuidIdentifierSchema).optional(),
    properties: patchObjectBodySchema.shape.properties,
    blocks: patchObjectBodySchema.shape.blocks,
    deleteRequested: patchObjectBodySchema.shape.deleteRequested,
  })
  .superRefine((data, ctx) => {
    const hasUpdate =
      data.properties !== undefined ||
      data.collections !== undefined ||
      data.blocks !== undefined ||
      data.deleteRequested !== undefined;
    if (!hasUpdate) {
      ctx.addIssue({
        code: "custom",
        message: "Provide at least one of `properties`, `collections`, or `blocks`.",
      });
    }
  });

const objectDeleteInputSchema = z.object({
  id: uuidIdentifierSchema,
  hard: z.boolean().optional(),
});

const objectCreateUrlInputSchema = createObjectFromUrlBodySchema;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Merges `--data` (when present) with positional args and top-level flags, then maps renamed or
 * nested convenience flags (`--collection`, `--title`, `--description`) into the API body shape
 * before Zod validation. Conflicts always fail with `usage_error` (exit code 2).
 */
function normalizeObjectMutationInput(
  raw: RawCommandInput,
  options: {
    readonly topLevelFlagKeys: readonly string[];
    readonly allowCollection?: boolean;
    readonly allowTitle?: boolean;
    readonly allowDescription?: boolean;
  },
): Record<string, unknown> {
  const topLevelFlags: Record<string, unknown> = { ...raw.args };
  for (const key of options.topLevelFlagKeys) {
    if (Object.hasOwn(raw.flags, key) && raw.flags[key] !== undefined) {
      topLevelFlags[key] = raw.flags[key];
    }
  }

  const base =
    "data" in raw ? mergeBody(raw.data, topLevelFlags) : { ...raw.defaults, ...topLevelFlags };

  if (options.allowCollection === true && raw.flags.collection !== undefined) {
    if (Object.hasOwn(base, "collections")) {
      throw new CliError(
        "usage_error",
        'The "collections" field is set both by --collection and by --data.',
        {
          hint: 'Set "collections" in one place only.',
          details: { field: "collections" },
        },
      );
    }
    base.collections = raw.flags.collection;
  }

  const hasTitleFlag = options.allowTitle === true && typeof raw.flags.title === "string";
  const hasDescriptionFlag =
    options.allowDescription === true && typeof raw.flags.description === "string";

  if (hasTitleFlag || hasDescriptionFlag) {
    const existingProps = base.properties;
    if (existingProps !== undefined && !isPlainRecord(existingProps)) {
      // Leave malformed `properties` untouched so Zod reports `invalid_input` on `properties`.
      return base;
    }

    if (hasTitleFlag && existingProps !== undefined && Object.hasOwn(existingProps, "title")) {
      throw new CliError(
        "usage_error",
        'The "properties.title" field is set both by --title and by --data.',
        {
          hint: 'Set "properties.title" in one place only.',
          details: { field: "properties.title" },
        },
      );
    }

    if (
      hasDescriptionFlag &&
      existingProps !== undefined &&
      Object.hasOwn(existingProps, "description")
    ) {
      throw new CliError(
        "usage_error",
        'The "properties.description" field is set both by --description and by --data.',
        {
          hint: 'Set "properties.description" in one place only.',
          details: { field: "properties.description" },
        },
      );
    }

    base.properties = {
      ...existingProps,
      ...(hasTitleFlag && {
        title: { type: "title", title: { value: raw.flags.title as string } },
      }),
      ...(hasDescriptionFlag && {
        description: { type: "text", text: { value: raw.flags.description as string } },
      }),
    };
  }

  return base;
}

async function createApiClient(
  context: CommandExecutionContext,
  options: { readonly allowDryRunWithoutToken: boolean },
): Promise<CapacitiesHttpClient> {
  let token: string | undefined;
  if (!options.allowDryRunWithoutToken || !context.dryRun) {
    const resolved = await requireToken(
      context.runtime.env,
      context.runtime.tokenStore,
      (warning) => context.output.warning(warning),
    );
    token = resolved.token;
    context.output.registerSecret(token);
  }

  return new CapacitiesHttpClient({
    token,
    version: CLI_VERSION,
    timeoutMs: context.timeoutMs,
    baseUrl: resolveApiBaseUrl(context.runtime.env),
    dryRun: context.dryRun,
    fetch: context.runtime.fetch,
    onWarning: (warning) => context.output.warning(warning),
  });
}

/**
 * Guarantees CLI-owned `changed: true` is always present on mutation results and cannot be
 * overwritten by an unexpected API payload field; wraps non-object schema-mismatch payloads as
 * `{ changed: true, data: raw }`.
 */
function attachChangedFlag(raw: GetObjectResponse): z.output<typeof mutatedObjectOutputSchema> {
  if (isPlainRecord(raw)) {
    return { ...raw, changed: true } as z.output<typeof mutatedObjectOutputSchema>;
  }
  return { changed: true, data: raw } as unknown as z.output<typeof mutatedObjectOutputSchema>;
}

function formatPropertyValue(prop: GetObjectResponse["properties"][string]): string {
  switch (prop.type) {
    case "title":
      return prop.title.value ?? "(empty)";
    case "text":
      return prop.text.value ?? "(empty)";
    case "number":
      return prop.number.value === null ? "(empty)" : String(prop.number.value);
    case "boolean":
      return prop.boolean.value === null ? "(empty)" : String(prop.boolean.value);
    case "url":
      return prop.url.value ?? "(empty)";
    case "date":
      if (prop.date.start === null) return "(empty)";
      return prop.date.end !== null ? `${prop.date.start} -> ${prop.date.end}` : prop.date.start;
    case "label":
      return prop.label.length === 0 ? "(none)" : prop.label.map((item) => item.name).join(", ");
    case "entity":
      return prop.entity.length === 0 ? "(none)" : prop.entity.map((item) => item.id).join(", ");
    case "aliases":
      return prop.aliases.value.length === 0 ? "(none)" : prop.aliases.value.join(", ");
    case "icon":
      return prop.icon.value === null
        ? "(none)"
        : `${prop.icon.value.val} (${prop.icon.value.type})`;
    case "createdAt":
      return prop.createdAt.value;
    case "lastUpdatedAt":
      return prop.lastUpdatedAt.value;
    case "richText":
      return prop.richText.value.map((token) => token.text).join("") || "(empty)";
  }
}

function renderObjectText(data: unknown, style: Style, statusLine?: string): string {
  const parsed = getObjectResponseSchema.safeParse(data);
  if (!parsed.success) {
    return JSON.stringify(data, null, 2);
  }
  const obj = parsed.data;
  const titleProp = obj.properties.title;
  const title =
    titleProp?.type === "title" && titleProp.title.value !== null && titleProp.title.value !== ""
      ? titleProp.title.value
      : undefined;

  const fields: Array<readonly [string, string]> = [];
  if (statusLine !== undefined) {
    fields.push(["Status", statusLine]);
  }
  if (title !== undefined) {
    fields.push(["Title", title]);
  }
  fields.push(["ID", obj.id]);
  fields.push(["Structure", obj.structureId]);
  fields.push(["Collections", String(obj.collections.length)]);

  if (obj.blocks !== undefined) {
    const blockCount = Object.values(obj.blocks).reduce((sum, list) => sum + list.length, 0);
    fields.push(["Blocks", `${blockCount} (${Object.keys(obj.blocks).length} fields)`]);
  }
  if (obj.files !== undefined && obj.files.length > 0) {
    fields.push(["Files", String(obj.files.length)]);
  }

  const lines = [formatFields(fields, style)];
  const otherProps = Object.entries(obj.properties).filter(([key]) => key !== "title");
  if (otherProps.length > 0) {
    lines.push("");
    lines.push(style.bold("Properties:"));
    lines.push(
      formatFields(
        otherProps.map(([key, prop]) => [key, formatPropertyValue(prop)] as const),
        style,
      ),
    );
  }

  return lines.join("\n");
}

export const objectGetCommand = defineCommand({
  path: ["object", "get"],
  summary: "Get a single Capacities object by ID.",
  description:
    "Use this command to inspect one object's properties, collections, block content, and attached media files by its UUID.",
  effect: "read",
  idempotent: true,
  arguments: [
    {
      syntax: "<id>",
      name: "id",
      description: "UUID of the object to fetch.",
      required: true,
    },
  ],
  examples: [
    {
      command: "capacities object get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --json",
      description: "Return the full object JSON.",
    },
    {
      command: "capacities object get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --pretty",
      description: "Display a readable summary of the object and its properties.",
    },
    {
      command:
        "capacities object get 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --fields id,structureId,properties.title",
      description: "Return only the id, structureId, and title property.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: objectGetInputSchema,
  output: getObjectResponseSchema,
  renderText(data, style) {
    return renderObjectText(data, style);
  },
  async run(input, context) {
    const client = await createApiClient(context, { allowDryRunWithoutToken: false });
    return client.callRoute(API_ROUTES.objectGet, {
      query: { id: input.id },
    });
  },
});

export const objectCreateCommand = defineCommand({
  path: ["object", "create"],
  summary: "Create a new object in the active Capacities space.",
  description:
    "Use this command to create a new object of a given structure. Pass a complete Capacities API payload with --data or use convenience flags (--structure-id, --title, --collection) for common fields. Run `capacities space structures` first to discover structure, property, and collection IDs.",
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
      flags: "--title <text>",
      name: "title",
      description: "Initial title property value (maps to properties.title).",
      type: "string",
    },
    {
      flags: "--collection <uuid>",
      name: "collection",
      description: "Collection UUID to assign (repeatable; maps to collections).",
      type: "string",
      repeatable: true,
    },
  ],
  normalizeInput: (raw) =>
    normalizeObjectMutationInput(raw, {
      topLevelFlagKeys: ["structureId"],
      allowCollection: true,
      allowTitle: true,
    }),
  examples: [
    {
      command: 'capacities object create --structure-id RootPage --title "Meeting Notes"',
      description: "Create a page using convenience flags.",
    },
    {
      command:
        'capacities object create --data \'{"structureId":"RootPage","properties":{"title":{"type":"title","title":{"value":"New Page"}}}}\'',
      description: "Create an object with an inline JSON body.",
    },
    {
      command: 'capacities object create --structure-id RootPage --title "Preview" --dry-run',
      description: "Validate input and preview the POST /object request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: objectCreateInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Created object");
  },
  async run(input, context) {
    const body: CreateObjectBody = {
      structureId: input.structureId,
      ...(input.collections !== undefined && { collections: input.collections }),
      ...(input.properties !== undefined && { properties: input.properties }),
      ...(input.blocks !== undefined && { blocks: input.blocks }),
    };

    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    const created = await client.callRoute(API_ROUTES.objectCreate, { body });
    return attachChangedFlag(created);
  },
});

export const objectUpdateCommand = defineCommand({
  path: ["object", "update"],
  summary: "Update properties, collections, or blocks on an existing object.",
  description:
    "Use this command to patch an existing object by UUID. Provide at least one of properties, collections, or blocks via --data or convenience flags (--title, --collection). Setting deleteRequested: true in --data is rejected to prevent bypassing destructive confirmation; use `capacities object delete <id>` instead (deleteRequested: false is allowed to restore a trashed object).",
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
      flags: "--title <text>",
      name: "title",
      description: "Updated title property value (maps to properties.title).",
      type: "string",
    },
    {
      flags: "--collection <uuid>",
      name: "collection",
      description: "Collection UUID to assign (repeatable; replaces collections).",
      type: "string",
      repeatable: true,
    },
  ],
  normalizeInput: (raw) =>
    normalizeObjectMutationInput(raw, {
      topLevelFlagKeys: [],
      allowCollection: true,
      allowTitle: true,
    }),
  examples: [
    {
      command:
        'capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --title "Renamed Page"',
      description: "Update an object's title using a convenience flag.",
    },
    {
      command:
        'capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --data \'{"properties":{"author":{"type":"text","text":{"value":"Martin Kleppmann"}}}}\'',
      description: "Patch typed properties using --data.",
    },
    {
      command:
        'capacities object update 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --title "Preview" --dry-run',
      description: "Validate input and preview the PATCH /object request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: objectUpdateInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Updated object");
  },
  async run(input, context) {
    if (input.deleteRequested === true) {
      throw new CliError(
        "invalid_input",
        "Setting `deleteRequested: true` is not allowed in `capacities object update`.",
        {
          hint: "Use `capacities object delete <id>` so deletion goes through confirmation checks. (`deleteRequested: false` is permitted to restore a trashed object.)",
          details: {
            issues: [
              {
                path: "deleteRequested",
                message:
                  "Destructive deletion is disallowed via `object update`; use `capacities object delete <id>` instead.",
              },
            ],
          },
          nextSteps: [
            {
              command: `capacities object delete ${input.id}`,
              description: "Move this object to trash with confirmation.",
            },
          ],
        },
      );
    }

    const body: PatchObjectBody = {
      id: input.id,
      ...(input.collections !== undefined && { collections: input.collections }),
      ...(input.properties !== undefined && { properties: input.properties }),
      ...(input.blocks !== undefined && { blocks: input.blocks }),
      ...(input.deleteRequested !== undefined && { deleteRequested: input.deleteRequested }),
    };

    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    const updated = await client.callRoute(API_ROUTES.objectUpdate, { body });
    return attachChangedFlag(updated);
  },
});

export const objectDeleteCommand = defineCommand({
  path: ["object", "delete"],
  summary: "Delete an object (moves to trash by default, or permanently deletes with --hard).",
  description:
    "Use this command to move an object to trash (default) or permanently delete it with --hard (`hardDelete=true`). Both modes require confirmation (pass --yes in non-interactive environments). Use --dry-run to preview the DELETE /object request offline.",
  effect: "destructive",
  idempotent: true,
  arguments: [
    {
      syntax: "<id>",
      name: "id",
      description: "UUID of the object to delete.",
      required: true,
    },
  ],
  options: [
    {
      flags: "--hard",
      name: "hard",
      description: "Permanently delete the object instead of moving it to trash.",
      type: "boolean",
      defaultValue: false,
    },
  ],
  confirmPrompt: (input) =>
    input.hard === true
      ? `Permanently delete object ${input.id}? This cannot be undone.`
      : `Move object ${input.id} to trash?`,
  examples: [
    {
      command: "capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --yes",
      description: "Move an object to trash without prompting.",
    },
    {
      command: "capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --hard --yes",
      description: "Permanently delete an object.",
    },
    {
      command: "capacities object delete 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --hard --dry-run",
      description: "Preview the permanent deletion request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: objectDeleteInputSchema,
  output: deleteObjectOutputSchema,
  renderText(data, style) {
    return formatFields(
      [
        ["Status", data.hardDelete ? "Permanently deleted object" : "Moved object to trash"],
        ["ID", data.id],
        ["Hard Delete", String(data.hardDelete)],
      ],
      style,
    );
  },
  async run(input, context) {
    const hardDelete = input.hard === true;
    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    await client.callRoute(API_ROUTES.objectDelete, {
      query: hardDelete ? { id: input.id, hardDelete: true } : { id: input.id },
    });
    return {
      changed: true,
      id: input.id,
      hardDelete,
    };
  },
});

export const objectCreateUrlCommand = defineCommand({
  path: ["object", "create-url"],
  summary: "Capture a URL as a web resource or media object.",
  description:
    "Use this command to save a URL into the active space via POST /object/url, with optional title, description, and either Markdown or block notes (mutually exclusive). Note: the Capacities API rate-limits POST /object/url to 10 requests per 60 seconds.",
  effect: "write",
  idempotent: false,
  acceptsData: true,
  arguments: [
    {
      syntax: "[url]",
      name: "url",
      description: "URL to capture (required unless provided in --data).",
      required: false,
    },
  ],
  options: [
    {
      flags: "--title <text>",
      name: "title",
      description: "Optional title override (maps to properties.title).",
      type: "string",
    },
    {
      flags: "--description <text>",
      name: "description",
      description: "Optional description override (maps to properties.description).",
      type: "string",
    },
    {
      flags: "--markdown <text>",
      name: "markdown",
      description: "Optional Markdown notes to attach (mutually exclusive with blocks).",
      type: "string",
    },
  ],
  normalizeInput: (raw) =>
    normalizeObjectMutationInput(raw, {
      topLevelFlagKeys: ["markdown"],
      allowTitle: true,
      allowDescription: true,
    }),
  examples: [
    {
      command:
        'capacities object create-url https://example.com/article --title "Example" --markdown "Key takeaways"',
      description: "Capture a URL with title and Markdown notes.",
    },
    {
      command:
        'capacities object create-url --data \'{"url":"https://example.com/article","markdown":"Notes"}\'',
      description: "Capture a URL using a JSON payload.",
    },
    {
      command: "capacities object create-url https://example.com/article --dry-run",
      description: "Validate input and preview the POST /object/url request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: objectCreateUrlInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Captured URL object");
  },
  async run(input, context) {
    const body: CreateObjectFromUrlBody = {
      url: input.url,
      ...(input.markdown !== undefined && { markdown: input.markdown }),
      ...(input.blocks !== undefined && { blocks: input.blocks }),
      ...(input.properties !== undefined && { properties: input.properties }),
    };

    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    const created = await client.callRoute(API_ROUTES.objectCreateUrl, { body });
    return attachChangedFlag(created);
  },
});

export const OBJECT_COMMANDS: readonly AnyCommandDefinition[] = [
  objectGetCommand,
  objectCreateCommand,
  objectUpdateCommand,
  objectDeleteCommand,
  objectCreateUrlCommand,
];
