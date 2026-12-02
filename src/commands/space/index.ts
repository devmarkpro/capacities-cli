import { getSpaceResponseSchema, getSpaceStructuresResponseSchema } from "@capacities/api";
import { z } from "zod";
import { CapacitiesHttpClient, resolveApiBaseUrl } from "../../api/client";
import { API_ROUTES } from "../../api/routes";
import { requireToken } from "../../auth/token-store";
import { type AnyCommandDefinition, defineCommand } from "../../cli/command";
import { formatFields, formatTable } from "../../core/style";
import { CLI_VERSION } from "../../version";

export const spaceGetCommand = defineCommand({
  path: ["space", "get"],
  summary: "Get the space bound to the active API token.",
  description:
    "Use this command to inspect the Capacities space tied to your API token (id, title and icon when set) before creating or querying objects.",
  effect: "read",
  idempotent: true,
  examples: [
    {
      command: "capacities space get --json",
      description: "Return the space metadata as JSON.",
    },
    {
      command: "capacities space get --pretty",
      description: "Display the space title and ID in readable text.",
    },
    {
      command: "capacities space get --fields id,title",
      description: "Return only the id and title fields.",
    },
  ],
  environment: [
    {
      name: "CAPACITIES_API_TOKEN",
      description: "API token used for requests (takes precedence over the keychain).",
    },
    {
      name: "CAPACITIES_API_URL",
      description: "Optional HTTPS base URL override for the Capacities API.",
    },
  ],
  input: z.object({}),
  output: getSpaceResponseSchema,
  renderText(data, style) {
    const parsed = getSpaceResponseSchema.safeParse(data);
    if (!parsed.success) {
      return JSON.stringify(data, null, 2);
    }
    const space = parsed.data;
    const fields: Array<readonly [string, string]> = [
      ["Title", space.title],
      ["ID", space.id],
    ];
    if (space.icon !== undefined) {
      fields.push(["Icon", `${space.icon.val} (${space.icon.type})`]);
    }
    return formatFields(fields, style);
  },
  async run(_input, context) {
    const { token } = await requireToken(
      context.runtime.env,
      context.runtime.tokenStore,
      (warning) => context.output.warning(warning),
    );
    context.output.registerSecret(token);
    const client = new CapacitiesHttpClient({
      token,
      version: CLI_VERSION,
      timeoutMs: context.timeoutMs,
      baseUrl: resolveApiBaseUrl(context.runtime.env),
      dryRun: context.dryRun,
      fetch: context.runtime.fetch,
      onWarning: (warning) => context.output.warning(warning),
    });

    return client.callRoute(API_ROUTES.spaceGet);
  },
});

export const spaceStructuresCommand = defineCommand({
  path: ["space", "structures"],
  summary: "List structures, properties and collections in the space.",
  description:
    "Use this command to discover every object structure available in the space, including its property definitions and collections, before creating or filtering objects.",
  effect: "read",
  idempotent: true,
  examples: [
    {
      command: "capacities space structures --json",
      description: "Return all space structures, property definitions and collections as JSON.",
    },
    {
      command: "capacities space structures --pretty",
      description: "List structures in a readable table.",
    },
    {
      command: "capacities space structures --fields structures.id,structures.title",
      description: "Return only the id and title of each structure.",
    },
  ],
  environment: [
    {
      name: "CAPACITIES_API_TOKEN",
      description: "API token used for requests (takes precedence over the keychain).",
    },
    {
      name: "CAPACITIES_API_URL",
      description: "Optional HTTPS base URL override for the Capacities API.",
    },
  ],
  input: z.object({}),
  output: getSpaceStructuresResponseSchema,
  renderText(data, style) {
    const parsed = getSpaceStructuresResponseSchema.safeParse(data);
    if (!parsed.success) {
      return JSON.stringify(data, null, 2);
    }
    const structures = parsed.data.structures;
    if (structures.length === 0) {
      return "No structures found.";
    }
    return formatTable(
      structures,
      [
        { header: "ID", value: (row) => row.id },
        { header: "TITLE", value: (row) => row.title },
        { header: "PROPERTIES", value: (row) => String(row.propertyDefinitions.length) },
        { header: "COLLECTIONS", value: (row) => String(row.collections.length) },
      ],
      style,
    );
  },
  async run(_input, context) {
    const { token } = await requireToken(
      context.runtime.env,
      context.runtime.tokenStore,
      (warning) => context.output.warning(warning),
    );
    context.output.registerSecret(token);
    const client = new CapacitiesHttpClient({
      token,
      version: CLI_VERSION,
      timeoutMs: context.timeoutMs,
      baseUrl: resolveApiBaseUrl(context.runtime.env),
      dryRun: context.dryRun,
      fetch: context.runtime.fetch,
      onWarning: (warning) => context.output.warning(warning),
    });

    return client.callRoute(API_ROUTES.spaceStructures);
  },
});

export const SPACE_COMMANDS: readonly AnyCommandDefinition[] = [
  spaceGetCommand,
  spaceStructuresCommand,
];
