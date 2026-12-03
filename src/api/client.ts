import { CapacitiesApiError, PUBLIC_API_VERSION } from "@capacities/api";
import type { z } from "zod";
import { createAuthRequiredCliError } from "../auth/token-store";
import { REPOSITORY_URL } from "../cli/constants";
import type { FetchLike } from "../cli/runtime";
import { DryRunInterrupt } from "../core/dry-run";
import { CliError } from "../core/errors";
import type { Environment } from "../core/io";
import type { Warning } from "../core/output";
import { mapCapacitiesApiError } from "./errors";
import type { ApiRoute, HttpMethod } from "./routes";

export const DEFAULT_CAPACITIES_API_URL = "https://api.capacities.io";

export interface ApiClientConfig {
  /** Optional in dry-run mode so mutating commands can describe requests without credentials. */
  readonly token?: string | undefined;
  readonly version: string;
  readonly timeoutMs: number;
  readonly baseUrl?: string;
  readonly dryRun?: boolean;
  readonly fetch: FetchLike;
  readonly onWarning?: (warning: Warning) => void;
}

export type QueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly (string | number | boolean | null | undefined)[]
  | { readonly [key: string]: QueryValue };

export interface RequestOptions {
  readonly query?: Readonly<Record<string, QueryValue>>;
  readonly body?: unknown;
  /** Raw binary payload sent with `Content-Type: application/octet-stream`. Mutually exclusive with `body`. */
  readonly binaryBody?: Uint8Array;
}

/**
 * Resolves and validates `CAPACITIES_API_URL`. Non-HTTPS URLs are refused unless they point to
 * `localhost` or `127.0.0.1`, so an API token is never sent in clear text over the network.
 */
export function resolveApiBaseUrl(env: Environment): string {
  const raw = env.CAPACITIES_API_URL?.trim();
  const value = raw !== undefined && raw !== "" ? raw : DEFAULT_CAPACITIES_API_URL;
  return validateApiBaseUrl(value);
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end--;
  }
  return value.slice(0, end);
}

export function validateApiBaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new CliError("insecure_api_url", `Invalid CAPACITIES_API_URL "${rawUrl}".`, {
      hint: "Set CAPACITIES_API_URL to a valid HTTPS URL (or http://localhost, http://127.0.0.1, or http://[::1] for local tests).",
      details: { env: "CAPACITIES_API_URL" },
    });
  }

  if (parsed.protocol === "https:") {
    return stripTrailingSlashes(rawUrl);
  }

  const isLocalHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]");

  if (!isLocalHttp) {
    throw new CliError(
      "insecure_api_url",
      `Refusing to send an API token to non-HTTPS URL "${rawUrl}".`,
      {
        hint: "Use an https:// URL for CAPACITIES_API_URL (plain HTTP is only allowed for localhost, 127.0.0.1, and [::1]).",
        details: { env: "CAPACITIES_API_URL", protocol: parsed.protocol, host: parsed.hostname },
      },
    );
  }

  return stripTrailingSlashes(rawUrl);
}

export function buildUserAgent(version: string): string {
  return `capacities-cli/${version} (community; +${REPOSITORY_URL})`;
}

/**
 * Thin HTTP client on top of `fetch` that enforces timeouts across headers and body reads,
 * community User-Agent, API version header, dry-run interception, response validation and spec
 * error mapping.
 */
export class CapacitiesHttpClient {
  private readonly baseUrl: string;
  private readonly userAgent: string;

  constructor(private readonly config: ApiClientConfig) {
    this.baseUrl = validateApiBaseUrl(config.baseUrl ?? DEFAULT_CAPACITIES_API_URL);
    this.userAgent = buildUserAgent(config.version);
  }

  async callRoute(route: ApiRoute<undefined>, options?: RequestOptions): Promise<undefined>;
  async callRoute<ResponseSchema extends z.ZodType>(
    route: ApiRoute<ResponseSchema>,
    options?: RequestOptions,
  ): Promise<z.output<ResponseSchema>>;
  async callRoute<ResponseSchema extends z.ZodType | undefined>(
    route: ApiRoute<ResponseSchema>,
    options: RequestOptions = {},
  ): Promise<ResponseSchema extends z.ZodType ? z.output<ResponseSchema> : undefined> {
    const raw = await this.request(route.method, route.path, options);
    if (route.responseSchema === undefined) {
      return undefined as ResponseSchema extends z.ZodType ? z.output<ResponseSchema> : undefined;
    }

    const parsed = route.responseSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data as ResponseSchema extends z.ZodType ? z.output<ResponseSchema> : undefined;
    }

    if (raw === undefined) {
      throw new CliError(
        "api_error",
        `Capacities API returned an empty response for ${route.method} ${route.path}.`,
        {
          hint: "Verify CAPACITIES_API_URL points to the Capacities API and retry.",
          details: { method: route.method, path: route.path },
        },
      );
    }

    const issueSummary = parsed.error.issues
      .map((issue) => `${issue.path.map(String).join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    this.config.onWarning?.({
      code: "response_schema_mismatch",
      message: `API response for ${route.method} ${route.path} did not match the expected SDK schema (${issueSummary}). Returning raw response data.`,
    });
    return raw as ResponseSchema extends z.ZodType ? z.output<ResponseSchema> : undefined;
  }

  async request(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<unknown> {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${this.baseUrl}${normalizedPath}`);
    const queryRecord: Record<string, string | string[]> = {};

    if (options.query !== undefined) {
      appendQueryParams(url, options.query, queryRecord);
    }

    const token = this.config.token;
    const headers: Record<string, string> = {
      Authorization: token !== undefined ? `Bearer ${token}` : "Bearer <token>",
      "User-Agent": this.userAgent,
      "X-Capacities-Api-Version": PUBLIC_API_VERSION,
      Accept: "application/json",
    };

    if (options.body !== undefined && options.binaryBody !== undefined) {
      throw new CliError(
        "internal_error",
        "Cannot provide both JSON body and binaryBody in the same request.",
      );
    }

    const allowsBody = method !== "GET" && method !== "DELETE";
    const hasJsonBody = allowsBody && options.body !== undefined;
    const hasBinaryBody = allowsBody && options.binaryBody !== undefined;
    if (hasJsonBody) {
      headers["Content-Type"] = "application/json";
    } else if (hasBinaryBody) {
      headers["Content-Type"] = "application/octet-stream";
    }

    // In dry-run mode, never send any request to the API (including preliminary GETs).
    if (this.config.dryRun === true) {
      const dryRunBody = hasJsonBody
        ? options.body
        : hasBinaryBody && options.binaryBody !== undefined
          ? {
              contentType: "application/octet-stream",
              byteLength: options.binaryBody.byteLength,
            }
          : undefined;
      throw new DryRunInterrupt({
        method,
        url: url.toString(),
        ...(Object.keys(queryRecord).length > 0 && { query: queryRecord }),
        ...(dryRunBody !== undefined && { body: dryRunBody }),
        headers,
      });
    }

    if (token === undefined || token.trim() === "") {
      throw createAuthRequiredCliError();
    }

    const fetchBody = hasJsonBody
      ? JSON.stringify(options.body)
      : hasBinaryBody && options.binaryBody !== undefined
        ? options.binaryBody
        : undefined;

    let response: Response;
    let bodyText: string;
    try {
      response = await this.config.fetch(url.toString(), {
        method,
        headers,
        ...(fetchBody !== undefined && { body: fetchBody }),
        ...(hasBinaryBody && { redirect: "error" }),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
      bodyText = response.status === 204 ? "" : await response.text();
    } catch (error) {
      throw mapFetchError(error, this.config.timeoutMs);
    }

    if (!response.ok) {
      const rawApiCode = extractRawApiCode(bodyText);
      const replayResponse = new Response(bodyText, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
      const apiError = await CapacitiesApiError.fromResponse(replayResponse);
      throw mapCapacitiesApiError(apiError, response.headers, rawApiCode);
    }

    if (response.status === 204 || bodyText.trim() === "") {
      return undefined;
    }

    try {
      return JSON.parse(bodyText) as unknown;
    } catch (error) {
      throw new CliError("api_error", "Capacities API returned a non-JSON response.", {
        hint: "Verify CAPACITIES_API_URL points to the Capacities API.",
        details: { status: response.status, reason: (error as Error).message },
        cause: error,
      });
    }
  }
}

function appendQueryParams(
  url: URL,
  params: Readonly<Record<string, QueryValue>>,
  queryRecord: Record<string, string | string[]>,
  prefix?: string,
): void {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix !== undefined ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      const items: string[] = [];
      for (const item of value) {
        if (item === undefined || item === null) continue;
        const str = String(item);
        url.searchParams.append(name, str);
        items.push(str);
      }
      if (items.length > 0) {
        queryRecord[name] = items;
      }
      continue;
    }
    if (typeof value === "object") {
      appendQueryParams(url, value as Readonly<Record<string, QueryValue>>, queryRecord, name);
      continue;
    }
    const str = String(value);
    url.searchParams.append(name, str);
    queryRecord[name] = str;
  }
}

function extractRawApiCode(bodyText: string): string | undefined {
  if (bodyText.trim() === "") {
    return undefined;
  }
  try {
    const parsed = JSON.parse(bodyText) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      typeof (parsed as { code?: unknown }).code === "string"
    ) {
      return (parsed as { code: string }).code;
    }
  } catch {
    // Non-JSON error bodies fall back to SDK status inference.
  }
  return undefined;
}

function mapFetchError(error: unknown, timeoutMs: number): CliError {
  if (isTimeoutError(error)) {
    const seconds = timeoutMs / 1000;
    return new CliError("timeout", `Request timed out after ${seconds}s.`, {
      hint: "Retry the command or raise the limit with --timeout <seconds>.",
      details: { timeoutMs },
      cause: error,
    });
  }

  const message = error instanceof Error ? error.message : String(error);
  return new CliError("network_error", `Could not reach the Capacities API: ${message}`, {
    hint: "Check your internet connection and CAPACITIES_API_URL, then retry.",
    cause: error,
  });
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error.name === "TimeoutError" || error.name === "AbortError") {
    return true;
  }
  const code = (error as { code?: unknown }).code;
  return code === "ABORT_ERR" || code === "ETIMEDOUT";
}
