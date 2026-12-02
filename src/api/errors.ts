import { type CapacitiesApiError, CapacitiesErrorCode } from "@capacities/api";
import { CliError, type ErrorCode, type NextStep } from "../core/errors";

export interface RateLimitInfo {
  readonly limit?: number;
  readonly remaining?: number;
  readonly reset?: number;
}

/**
 * Parses the structured `RateLimit` header (`limit=10, remaining=0, reset=42`) or falls back to
 * `Retry-After` (delta-seconds or HTTP-date).
 */
export function parseRateLimitHeaders(headers: Headers, nowMs = Date.now()): RateLimitInfo {
  const rateLimitHeader = headers.get("RateLimit");
  let limit: number | undefined;
  let remaining: number | undefined;
  let reset: number | undefined;

  if (rateLimitHeader !== null) {
    for (const part of rateLimitHeader.split(",")) {
      const match = /^\s*([a-zA-Z0-9_-]+)\s*=\s*(\d+)\s*$/.exec(part);
      if (match === null) continue;
      const key = match[1]?.toLowerCase();
      const value = Number(match[2]);
      if (!Number.isFinite(value)) continue;
      if (key === "limit") limit = value;
      if (key === "remaining") remaining = value;
      if (key === "reset") reset = value;
    }
  }

  if (reset === undefined) {
    const retryAfter = headers.get("Retry-After");
    if (retryAfter !== null) {
      const trimmed = retryAfter.trim();
      if (/^\d+$/.test(trimmed)) {
        reset = Number(trimmed);
      } else {
        const parsedDate = Date.parse(trimmed);
        if (Number.isFinite(parsedDate)) {
          reset = Math.max(0, Math.ceil((parsedDate - nowMs) / 1000));
        }
      }
    }
  }

  return {
    ...(limit !== undefined && { limit }),
    ...(remaining !== undefined && { remaining }),
    ...(reset !== undefined && { reset }),
  };
}

/**
 * Converts a `CapacitiesApiError` (and its HTTP response headers) into a `CliError` matching the
 * mapping table in the `cli-errors` spec.
 */
export function mapCapacitiesApiError(
  error: CapacitiesApiError,
  headers: Headers,
  rawApiCode?: string,
): CliError {
  const rateLimit = parseRateLimitHeaders(headers);
  const { code, hint, nextSteps } = mapApiCode(error, rateLimit);

  const details: Record<string, unknown> = {
    apiCode: rawApiCode ?? error.code,
    status: error.status,
  };

  const scopeDetails = error.scopeDetails;
  if (scopeDetails !== undefined) {
    details.missingScopes = scopeDetails.missingScopes;
  } else if (
    error.code === CapacitiesErrorCode.ScopeInsufficient &&
    isRecord(error.details) &&
    Array.isArray(error.details.missingScopes)
  ) {
    details.missingScopes = error.details.missingScopes;
  }

  if (code === "rate_limited" && rateLimit.reset !== undefined) {
    details.retryAfterSeconds = rateLimit.reset;
  }
  if (rateLimit.limit !== undefined && code === "rate_limited") {
    details.limit = rateLimit.limit;
  }
  if (rateLimit.remaining !== undefined && code === "rate_limited") {
    details.remaining = rateLimit.remaining;
  }

  if (error.details !== undefined && !("missingScopes" in details)) {
    details.apiDetails = error.details;
  }

  return new CliError(code, error.message || `Capacities API returned HTTP ${error.status}.`, {
    ...(hint !== undefined && { hint }),
    details,
    ...(nextSteps !== undefined && { nextSteps }),
    cause: error,
  });
}

function mapApiCode(
  error: CapacitiesApiError,
  rateLimit: RateLimitInfo,
): { code: ErrorCode; hint?: string; nextSteps?: readonly NextStep[] } {
  switch (error.code) {
    case CapacitiesErrorCode.NotAuthenticated:
      return {
        code: "not_authenticated",
        hint: "Check that your token is valid, or store a new one with `capacities auth login` or `CAPACITIES_API_TOKEN`.",
        nextSteps: [
          {
            command: "capacities auth login",
            description: "Store a valid Capacities API token in the OS keychain.",
          },
        ],
      };
    case CapacitiesErrorCode.ScopeInsufficient:
      return {
        code: "scope_insufficient",
        hint: "Generate a Capacities API token with the required scopes and authenticate again.",
      };
    case CapacitiesErrorCode.NotFound:
      return {
        code: "not_found",
        hint: "Check that the requested resource ID exists in the space bound to your token.",
      };
    case CapacitiesErrorCode.InvalidInput:
      return {
        code: "invalid_input",
        hint: "Check the request parameters and body against `capacities schema <command>`.",
      };
    case CapacitiesErrorCode.RateLimitExceeded:
      return {
        code: "rate_limited",
        hint:
          rateLimit.reset !== undefined
            ? `Wait ${rateLimit.reset} seconds before retrying the request.`
            : "Wait a moment before retrying the request.",
      };
    case CapacitiesErrorCode.ObjectCreationQuotaReached:
      return {
        code: "quota_reached",
        hint: "The space has reached its object creation quota. Wait for the quota to reset or upgrade the Capacities plan.",
      };
    case CapacitiesErrorCode.ServerError:
    case CapacitiesErrorCode.ServiceUnavailable:
      return {
        code: "server_error",
        hint: "Capacities reported a temporary server error. Retry shortly.",
      };
    default:
      if (error.status >= 500 && error.status < 600) {
        return {
          code: "server_error",
          hint: "Capacities reported a temporary server error. Retry shortly.",
        };
      }
      return {
        code: "api_error",
        hint: "Inspect details.apiCode and details.status for the upstream error.",
      };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
