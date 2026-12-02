import { ExitCode } from "./exit-codes";

interface ErrorCodeDefinition {
  readonly exitCode: ExitCode;
  readonly retryable: boolean;
  readonly description: string;
}

/**
 * Every error code the CLI can emit. Exit code and retryability are derived from this table, so
 * an error can never be raised with an exit code that contradicts its code.
 */
export const ERROR_CODES = {
  usage_error: {
    exitCode: ExitCode.Usage,
    retryable: false,
    description: "The command, an option or an argument is invalid.",
  },
  invalid_input: {
    exitCode: ExitCode.Usage,
    retryable: false,
    description: "Input failed validation, locally or at the Capacities API.",
  },
  insecure_api_url: {
    exitCode: ExitCode.Usage,
    retryable: false,
    description: "CAPACITIES_API_URL is not HTTPS, so the token would be sent in clear text.",
  },
  auth_required: {
    exitCode: ExitCode.Auth,
    retryable: false,
    description: "No API token is available.",
  },
  not_authenticated: {
    exitCode: ExitCode.Auth,
    retryable: false,
    description: "The Capacities API rejected the token.",
  },
  scope_insufficient: {
    exitCode: ExitCode.Auth,
    retryable: false,
    description: "The token lacks a scope the request needs.",
  },
  keychain_unavailable: {
    exitCode: ExitCode.General,
    retryable: false,
    description: "No OS keychain is available to store the token.",
  },
  keychain_access_denied: {
    exitCode: ExitCode.Auth,
    retryable: false,
    description: "The OS keychain is locked or denied access.",
  },
  not_found: {
    exitCode: ExitCode.NotFound,
    retryable: false,
    description: "The requested resource does not exist.",
  },
  rate_limited: {
    exitCode: ExitCode.RateLimited,
    retryable: true,
    description: "The Capacities API rate limit was reached.",
  },
  quota_reached: {
    exitCode: ExitCode.QuotaReached,
    retryable: false,
    description: "The object creation quota of the space was reached.",
  },
  network_error: {
    exitCode: ExitCode.Network,
    retryable: true,
    description: "The Capacities API could not be reached.",
  },
  timeout: {
    exitCode: ExitCode.Network,
    retryable: true,
    description: "The Capacities API did not answer within the timeout.",
  },
  server_error: {
    exitCode: ExitCode.Server,
    retryable: true,
    description: "The Capacities API reported a server error.",
  },
  api_error: {
    exitCode: ExitCode.General,
    retryable: false,
    description: "The Capacities API returned an error the CLI does not recognize.",
  },
  confirmation_required: {
    exitCode: ExitCode.ConfirmationRequired,
    retryable: false,
    description: "A destructive command needs confirmation.",
  },
  internal_error: {
    exitCode: ExitCode.General,
    retryable: false,
    description: "An unexpected error inside the CLI.",
  },
} as const satisfies Record<string, ErrorCodeDefinition>;

export type ErrorCode = keyof typeof ERROR_CODES;

/** A command an agent can run next to recover from an error or continue its work. */
export interface NextStep {
  readonly command: string;
  readonly description: string;
}

export interface CliErrorOptions {
  readonly hint?: string;
  readonly details?: Record<string, unknown>;
  readonly nextSteps?: readonly NextStep[];
  readonly cause?: unknown;
}

/** The `error` object of the structured error envelope written to standard error. */
export interface ErrorPayload {
  readonly code: ErrorCode;
  readonly message: string;
  readonly exitCode: ExitCode;
  readonly retryable: boolean;
  readonly hint?: string;
  readonly details?: Record<string, unknown>;
  readonly nextSteps?: readonly NextStep[];
}

/** The only error type that reaches the user. Every other failure is converted into one. */
export class CliError extends Error {
  readonly code: ErrorCode;
  readonly exitCode: ExitCode;
  readonly retryable: boolean;
  readonly hint: string | undefined;
  readonly details: Record<string, unknown> | undefined;
  readonly nextSteps: readonly NextStep[] | undefined;

  constructor(code: ErrorCode, message: string, options: CliErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = "CliError";
    this.code = code;
    this.exitCode = ERROR_CODES[code].exitCode;
    this.retryable = ERROR_CODES[code].retryable;
    this.hint = options.hint;
    this.details = options.details;
    this.nextSteps = options.nextSteps;
  }

  toPayload(): ErrorPayload {
    return {
      code: this.code,
      message: this.message,
      exitCode: this.exitCode,
      retryable: this.retryable,
      ...(this.hint !== undefined && { hint: this.hint }),
      ...(this.details !== undefined && { details: this.details }),
      ...(this.nextSteps !== undefined &&
        this.nextSteps.length > 0 && { nextSteps: this.nextSteps }),
    };
  }
}

/** Converts anything thrown into a CliError, keeping CliErrors as they are. */
export function toCliError(error: unknown): CliError {
  if (error instanceof CliError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new CliError("internal_error", `Unexpected error: ${message}`, {
    hint: "This is a bug in capacities-cli. Please report it with the command you ran.",
    cause: error,
  });
}
