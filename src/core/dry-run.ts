import { redactTokens, redactValue } from "./redact";

export interface DryRunRequest {
  readonly method: string;
  readonly url: string;
  readonly query?: Readonly<Record<string, string | readonly string[]>>;
  readonly body?: unknown;
  readonly headers: Readonly<Record<string, string>>;
}

export interface DryRunResult {
  readonly dryRun: true;
  readonly request: DryRunRequest;
}

/**
 * Thrown by the API client when a mutating request is attempted in `--dry-run` mode.
 * The command pipeline catches it and renders a DryRunResult, so a handler cannot accidentally
 * execute a write during a dry run.
 */
export class DryRunInterrupt extends Error {
  readonly request: DryRunRequest;

  constructor(request: DryRunRequest) {
    super("Dry run intercepted a mutating request.");
    this.name = "DryRunInterrupt";
    this.request = sanitizeDryRunRequest(request);
  }
}

export function createDryRunResult(request: DryRunRequest): DryRunResult {
  return {
    dryRun: true,
    request: sanitizeDryRunRequest(request),
  };
}

function sanitizeDryRunRequest(request: DryRunRequest): DryRunRequest {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    headers[key] =
      key.toLowerCase() === "authorization" ? redactAuthorization(value) : redactTokens(value);
  }
  return {
    method: request.method.toUpperCase(),
    url: redactTokens(request.url),
    ...(request.query !== undefined && { query: redactValue(request.query) }),
    ...(request.body !== undefined && { body: redactValue(request.body) }),
    headers,
  };
}

function redactAuthorization(value: string): string {
  const prefixMatch = /^Bearer[\t ]+/i.exec(value);
  if (prefixMatch !== null) {
    const token = value.slice(prefixMatch[0].length);
    if (token.length > 0 && !token.includes("\n") && !token.includes("\r")) {
      return token.startsWith("cap-api-") ? "Bearer cap-api-***" : "Bearer ***";
    }
  }
  return "***";
}
