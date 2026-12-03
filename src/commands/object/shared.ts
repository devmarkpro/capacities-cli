import {
  type GetObjectResponse,
  getObjectResponseSchema,
  publicApiStructureIdSchema,
} from "@capacities/api";
import { z } from "zod";
import { CapacitiesHttpClient, resolveApiBaseUrl } from "../../api/client";
import { requireToken } from "../../auth/token-store";
import type { CommandEnvironmentSpec, CommandExecutionContext } from "../../cli/command";
import { identifier } from "../../core/input";
import { formatFields, type Style } from "../../core/style";
import { CLI_VERSION } from "../../version";

export const API_ENVIRONMENT: readonly CommandEnvironmentSpec[] = [
  {
    name: "CAPACITIES_API_TOKEN",
    description: "API token used for requests (takes precedence over the keychain).",
  },
  {
    name: "CAPACITIES_API_URL",
    description: "Optional HTTPS base URL override for the Capacities API.",
  },
];

export const uuidIdentifierSchema = identifier(z.uuid());
export const structureIdentifierSchema = identifier(publicApiStructureIdSchema);

export const mutatedObjectOutputSchema = getObjectResponseSchema.extend({
  changed: z.boolean(),
});

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function createApiClient(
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
export function attachChangedFlag(
  raw: GetObjectResponse,
): z.output<typeof mutatedObjectOutputSchema> {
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

export function renderObjectText(data: unknown, style: Style, statusLine?: string): string {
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
