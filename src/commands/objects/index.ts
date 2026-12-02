import {
  listObjectsByCollectionParamsSchema,
  listObjectsByStructureParamsSchema,
  listObjectsByTagParamsSchema,
  listObjectsByTimeBodySchema,
  publicApiStructureIdSchema,
  searchObjectResultSchema,
  searchObjectsBodySchema,
  searchObjectsResponseSchema,
} from "@capacities/api";
import { z } from "zod";
import { CapacitiesHttpClient, type QueryValue, resolveApiBaseUrl } from "../../api/client";
import { API_ROUTES } from "../../api/routes";
import { requireToken } from "../../auth/token-store";
import {
  type AnyCommandDefinition,
  type CommandEnvironmentSpec,
  type CommandExecutionContext,
  type CommandOptionSpec,
  defineCommand,
} from "../../cli/command";
import { identifier } from "../../core/input";
import { mapApiListPage, paginatedListSchema } from "../../core/pagination";
import { formatTable, type Style } from "../../core/style";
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

const PAGINATION_OPTIONS: readonly CommandOptionSpec[] = [
  {
    flags: "--cursor <uuid>",
    name: "cursor",
    description: "Cursor returned by the previous page to continue pagination.",
    type: "string",
  },
  {
    flags: "--page-size <count>",
    name: "pageSize",
    description: "Number of results per page (1 to 100).",
    type: "number",
    defaultValue: 100,
  },
  {
    flags: "--all",
    name: "all",
    description: "Fetch every page and write one JSON item per line as NDJSON.",
    type: "boolean",
  },
];

const hardenedStructureIdSchema = identifier(publicApiStructureIdSchema);
const hardenedTagIdSchema = identifier(listObjectsByTagParamsSchema.shape.id);
const hardenedCollectionIdSchema = identifier(listObjectsByCollectionParamsSchema.shape.id);
const hardenedCursorSchema = identifier(listObjectsByStructureParamsSchema.shape.cursor.unwrap());

const paginationInputFields = {
  cursor: hardenedCursorSchema.optional(),
  pageSize: listObjectsByStructureParamsSchema.shape.pageSize,
  all: z.boolean().optional(),
};

const paginatedObjectListOutputSchema = paginatedListSchema(searchObjectResultSchema);

const searchInputSchema = searchObjectsBodySchema.extend({
  structureIds: z.array(hardenedStructureIdSchema).min(1).max(25).optional(),
});

const listByStructureInputSchema = z.object({
  structureId: identifier(listObjectsByStructureParamsSchema.shape.id),
  ...paginationInputFields,
});

const listByTagInputSchema = z.object({
  tagId: hardenedTagIdSchema,
  ...paginationInputFields,
});

const listByCollectionInputSchema = z.object({
  collectionId: hardenedCollectionIdSchema,
  ...paginationInputFields,
});

const timeRangeSchema = listObjectsByTimeBodySchema.shape.range;

const listByTimeInputSchema = z
  .object({
    mode: listObjectsByTimeBodySchema.shape.mode,
    from: timeRangeSchema.shape.from,
    to: timeRangeSchema.shape.to,
    structureId: z.array(hardenedStructureIdSchema).min(1).max(25).optional(),
    ...paginationInputFields,
  })
  .superRefine((data, ctx) => {
    const parsedRange = timeRangeSchema.safeParse({
      ...(data.from !== undefined && { from: data.from }),
      ...(data.to !== undefined && { to: data.to }),
    });
    if (!parsedRange.success) {
      for (const issue of parsedRange.error.issues) {
        ctx.addIssue({
          code: "custom",
          message: issue.message,
          path: issue.path.length > 0 ? issue.path : ["range"],
        });
      }
    }
  });

async function createApiClient(context: CommandExecutionContext): Promise<CapacitiesHttpClient> {
  const { token } = await requireToken(context.runtime.env, context.runtime.tokenStore, (warning) =>
    context.output.warning(warning),
  );
  context.output.registerSecret(token);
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

function renderObjectSummaryTable(
  items: readonly z.output<typeof searchObjectResultSchema>[],
  style: Style,
): string {
  if (items.length === 0) {
    return "No objects found.";
  }
  return formatTable(
    items,
    [
      { header: "ID", value: (row) => row.id },
      { header: "STRUCTURE", value: (row) => row.structureId },
      { header: "TITLE", value: (row) => row.title },
    ],
    style,
  );
}

function renderPaginatedObjectsText(
  data: z.output<typeof paginatedObjectListOutputSchema>,
  style: Style,
): string {
  const parsed = paginatedObjectListOutputSchema.safeParse(data);
  if (!parsed.success) {
    return JSON.stringify(data, null, 2);
  }
  const table = renderObjectSummaryTable(parsed.data.items, style);
  if (parsed.data.nextCursor !== null) {
    return `${table}\n\n${style.dim(`Next cursor: ${parsed.data.nextCursor}`)}`;
  }
  return table;
}

async function runPaginatedObjectList(
  route:
    | typeof API_ROUTES.objectsByStructure
    | typeof API_ROUTES.objectsByTag
    | typeof API_ROUTES.objectsByCollection
    | typeof API_ROUTES.objectsByTime,
  baseQuery: Readonly<Record<string, QueryValue>>,
  pagination: {
    readonly cursor?: string | undefined;
    readonly pageSize: number;
    readonly all?: boolean | undefined;
  },
  context: CommandExecutionContext,
): Promise<z.output<typeof paginatedObjectListOutputSchema>> {
  const client = await createApiClient(context);
  const fetchPage = (cursor: string | undefined) =>
    client.callRoute(route, {
      query: {
        ...baseQuery,
        pageSize: pagination.pageSize,
        ...(cursor !== undefined && { cursor }),
      },
    });

  if (pagination.all === true) {
    return context.streamPaginated({
      initialCursor: pagination.cursor,
      fetchPage,
      responseSchema: route.responseSchema,
    });
  }

  return mapApiListPage(await fetchPage(pagination.cursor), route.responseSchema);
}

export const objectsSearchCommand = defineCommand({
  path: ["objects", "search"],
  summary: "Search objects in the active space by title and semantic meaning.",
  description:
    "Use this command to find objects matching a text query, optionally filtered by structure IDs and limited to at most 50 results. Search is not cursor-paginated.",
  effect: "read",
  idempotent: true,
  acceptsData: true,
  arguments: [
    {
      syntax: "[query]",
      name: "query",
      description: "Search query text (1 to 512 characters; omit when provided via --data).",
      required: false,
    },
  ],
  options: [
    {
      flags: "--structure-id <id>",
      name: "structureId",
      field: "structureIds",
      description: "Filter results to a structure ID (repeatable, 1 to 25 items).",
      type: "string",
      repeatable: true,
    },
    {
      flags: "--limit <count>",
      name: "limit",
      description: "Maximum number of results to return (1 to 50, API default: 20).",
      type: "number",
    },
  ],
  environment: API_ENVIRONMENT,
  examples: [
    {
      command: 'capacities objects search "project alpha" --json',
      description: "Search for objects matching a query and return JSON results.",
    },
    {
      command: 'capacities objects search "roadmap" --structure-id RootPage --limit 10 --pretty',
      description: "Search pages and render results as a readable table.",
    },
    {
      command: 'capacities objects search --data \'{"query":"roadmap","limit":5}\'',
      description: "Send the raw Capacities search request body via --data.",
    },
  ],
  input: searchInputSchema,
  output: searchObjectsResponseSchema,
  renderText(data, style) {
    const parsed = searchObjectsResponseSchema.safeParse(data);
    if (!parsed.success) {
      return JSON.stringify(data, null, 2);
    }
    return renderObjectSummaryTable(parsed.data.results, style);
  },
  async run(input, context) {
    const client = await createApiClient(context);
    const body = {
      query: input.query,
      ...(input.structureIds !== undefined && { structureIds: input.structureIds }),
      ...(input.limit !== undefined && { limit: input.limit }),
    };
    return client.callRoute(API_ROUTES.objectsSearch, { body });
  },
});

export const objectsStructureCommand = defineCommand({
  path: ["objects", "structure"],
  summary: "List object summaries belonging to a structure.",
  description:
    "Use this command to list objects of a specific structure (UUID or built-in ID such as RootPage) with cursor pagination or --all NDJSON streaming.",
  effect: "read",
  idempotent: true,
  arguments: [
    {
      syntax: "<structureId>",
      name: "structureId",
      description: "Structure UUID or built-in ID (for example RootPage).",
      required: true,
    },
  ],
  options: PAGINATION_OPTIONS,
  environment: API_ENVIRONMENT,
  examples: [
    {
      command: "capacities objects structure RootPage --json",
      description: "Fetch the first page of pages as { items, nextCursor }.",
    },
    {
      command: "capacities objects structure RootPage --all --fields id,title",
      description: "Stream all pages as NDJSON keeping only id and title.",
    },
  ],
  input: listByStructureInputSchema,
  output: paginatedObjectListOutputSchema,
  renderText: renderPaginatedObjectsText,
  async run(input, context) {
    return runPaginatedObjectList(
      API_ROUTES.objectsByStructure,
      { id: input.structureId },
      { cursor: input.cursor, pageSize: input.pageSize, all: input.all },
      context,
    );
  },
});

export const objectsTagCommand = defineCommand({
  path: ["objects", "tag"],
  summary: "List object summaries that have a specific tag.",
  description:
    "Use this command to list objects tagged with a given tag UUID using cursor pagination or --all NDJSON streaming.",
  effect: "read",
  idempotent: true,
  arguments: [
    {
      syntax: "<tagId>",
      name: "tagId",
      description: "UUID of the tag to filter objects by.",
      required: true,
    },
  ],
  options: PAGINATION_OPTIONS,
  environment: API_ENVIRONMENT,
  examples: [
    {
      command: "capacities objects tag 5cd11f44-88f9-448b-9875-af8ff1a5b2b9 --json",
      description: "Fetch the first page of objects carrying a tag.",
    },
    {
      command: "capacities objects tag 5cd11f44-88f9-448b-9875-af8ff1a5b2b9 --all",
      description: "Stream all objects carrying a tag as NDJSON.",
    },
  ],
  input: listByTagInputSchema,
  output: paginatedObjectListOutputSchema,
  renderText: renderPaginatedObjectsText,
  async run(input, context) {
    return runPaginatedObjectList(
      API_ROUTES.objectsByTag,
      { id: input.tagId },
      { cursor: input.cursor, pageSize: input.pageSize, all: input.all },
      context,
    );
  },
});

export const objectsCollectionCommand = defineCommand({
  path: ["objects", "collection"],
  summary: "List object summaries in a collection.",
  description:
    "Use this command to list objects belonging to a collection (database) UUID using cursor pagination or --all NDJSON streaming.",
  effect: "read",
  idempotent: true,
  arguments: [
    {
      syntax: "<collectionId>",
      name: "collectionId",
      description: "UUID of the collection to list objects from.",
      required: true,
    },
  ],
  options: PAGINATION_OPTIONS,
  environment: API_ENVIRONMENT,
  examples: [
    {
      command: "capacities objects collection f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01 --json",
      description: "Fetch the first page of objects in a collection.",
    },
    {
      command: "capacities objects collection f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01 --pretty",
      description: "Render collection objects in a readable table.",
    },
  ],
  input: listByCollectionInputSchema,
  output: paginatedObjectListOutputSchema,
  renderText: renderPaginatedObjectsText,
  async run(input, context) {
    return runPaginatedObjectList(
      API_ROUTES.objectsByCollection,
      { id: input.collectionId },
      { cursor: input.cursor, pageSize: input.pageSize, all: input.all },
      context,
    );
  },
});

export const objectsTimeCommand = defineCommand({
  path: ["objects", "time"],
  summary: "List object summaries created or updated within a time range.",
  description:
    "Use this command to list objects filtered by creation or last-update timestamp. Requires --mode and at least one of --from or --to (ISO 8601 datetime with timezone offset).",
  effect: "read",
  idempotent: true,
  options: [
    {
      flags: "--mode <mode>",
      name: "mode",
      description: "Timestamp field to filter on: createdAt or lastUpdated (required).",
      type: "string",
    },
    {
      flags: "--from <iso8601>",
      name: "from",
      description:
        "Inclusive ISO 8601 start datetime with timezone offset (e.g. 2026-01-01T00:00:00.000Z).",
      type: "string",
    },
    {
      flags: "--to <iso8601>",
      name: "to",
      description:
        "Inclusive ISO 8601 end datetime with timezone offset (e.g. 2026-02-01T00:00:00.000Z).",
      type: "string",
    },
    {
      flags: "--structure-id <id>",
      name: "structureId",
      description: "Optional structure ID filter (repeatable, 1 to 25 items).",
      type: "string",
      repeatable: true,
    },
    ...PAGINATION_OPTIONS,
  ],
  environment: API_ENVIRONMENT,
  examples: [
    {
      command:
        "capacities objects time --mode createdAt --from 2026-01-01T00:00:00.000Z --to 2026-02-01T00:00:00.000Z",
      description: "List objects created in January 2026.",
    },
    {
      command:
        "capacities objects time --mode lastUpdated --from 2026-01-01T00:00:00.000Z --structure-id RootPage --all",
      description: "Stream all pages updated since January 2026 as NDJSON.",
    },
  ],
  input: listByTimeInputSchema,
  output: paginatedObjectListOutputSchema,
  renderText: renderPaginatedObjectsText,
  async run(input, context) {
    const range: Record<string, QueryValue> = {
      ...(input.from !== undefined && { from: input.from }),
      ...(input.to !== undefined && { to: input.to }),
    };
    return runPaginatedObjectList(
      API_ROUTES.objectsByTime,
      {
        mode: input.mode,
        range,
        ...(input.structureId !== undefined && { structureId: input.structureId }),
      },
      { cursor: input.cursor, pageSize: input.pageSize, all: input.all },
      context,
    );
  },
});

export const OBJECTS_COMMANDS: readonly AnyCommandDefinition[] = [
  objectsSearchCommand,
  objectsStructureCommand,
  objectsTagCommand,
  objectsCollectionCommand,
  objectsTimeCommand,
];
