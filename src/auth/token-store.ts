import type { TokenStore } from "../cli/runtime";
import { CliError } from "../core/errors";
import type { Environment } from "../core/io";
import type { Warning } from "../core/output";

export const KEYCHAIN_SERVICE = "capacities-cli";
export const KEYCHAIN_ACCOUNT = "api-token";

export type TokenSource = "env" | "keychain";

export interface ResolvedToken {
  readonly token: string;
  readonly source: TokenSource;
}

/**
 * Thrown by a `TokenStore` when the OS keychain is not available on the current machine (for
 * example headless Linux without a Secret Service provider).
 */
export class KeychainUnavailableError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "KeychainUnavailableError";
  }
}

/**
 * Thrown when an OS keychain exists on the machine, but accessing it failed (for example a locked
 * keychain or denied access prompt), so callers can distinguish that from "no token stored".
 */
export class KeychainAccessError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "KeychainAccessError";
  }
}

export function createKeychainUnavailableCliError(cause?: unknown): CliError {
  const reason = cause instanceof Error ? cause.message : undefined;
  return new CliError("keychain_unavailable", "No OS keychain is available to store the token.", {
    hint: "Set the CAPACITIES_API_TOKEN environment variable instead.",
    ...(reason !== undefined && { details: { reason } }),
    ...(cause !== undefined && { cause }),
  });
}

export function createAuthRequiredCliError(): CliError {
  return new CliError("auth_required", "No Capacities API token is available.", {
    hint: "Set CAPACITIES_API_TOKEN or run `capacities auth login` to store a token in the OS keychain.",
    details: { source: "none" },
    nextSteps: [
      {
        command: "capacities auth login",
        description: "Verify and store your Capacities API token in the OS keychain.",
      },
    ],
  });
}

/**
 * Resolves the active API token: `CAPACITIES_API_TOKEN` wins when set to a non-empty value,
 * otherwise falls back to the OS keychain. When the keychain is unavailable, read resolution
 * returns `undefined` instead of failing so headless environments work cleanly. When the
 * keychain is present but throws an access error (for example locked or denied), emits a
 * `keychain_read_failed` warning so the real cause is not silently hidden.
 */
export async function resolveOptionalToken(
  env: Environment,
  store: TokenStore,
  onWarning?: (warning: Warning) => void,
): Promise<ResolvedToken | undefined> {
  const envToken = env.CAPACITIES_API_TOKEN?.trim();
  if (envToken !== undefined && envToken !== "") {
    return { token: envToken, source: "env" };
  }

  try {
    const stored = await store.get();
    const trimmed = stored?.trim();
    if (trimmed !== undefined && trimmed !== "") {
      return { token: trimmed, source: "keychain" };
    }
  } catch (error) {
    if (error instanceof KeychainUnavailableError) {
      return undefined;
    }
    if (error instanceof KeychainAccessError) {
      onWarning?.({
        code: "keychain_read_failed",
        message: `Could not read token from OS keychain (${error.message}). Unlock your keychain or set CAPACITIES_API_TOKEN.`,
      });
      return undefined;
    }
    throw error;
  }

  return undefined;
}

export async function requireToken(
  env: Environment,
  store: TokenStore,
  onWarning?: (warning: Warning) => void,
): Promise<ResolvedToken> {
  const resolved = await resolveOptionalToken(env, store, onWarning);
  if (resolved === undefined) {
    throw createAuthRequiredCliError();
  }
  return resolved;
}

/** In-memory TokenStore for unit and in-process tests. */
export class MemoryTokenStore implements TokenStore {
  private token: string | undefined;

  constructor(initialToken?: string) {
    this.token = initialToken;
  }

  async get(): Promise<string | undefined> {
    return this.token;
  }

  async set(token: string): Promise<void> {
    this.token = token;
  }

  async delete(): Promise<boolean> {
    const existed = this.token !== undefined;
    this.token = undefined;
    return existed;
  }
}

/** TokenStore that simulates a machine without an OS keychain (for example headless Linux). */
export class UnavailableTokenStore implements TokenStore {
  async get(): Promise<string | undefined> {
    throw new KeychainUnavailableError("No OS keychain available.");
  }

  async set(): Promise<void> {
    throw new KeychainUnavailableError("No OS keychain available.");
  }

  async delete(): Promise<boolean> {
    throw new KeychainUnavailableError("No OS keychain available.");
  }
}

export interface BunSecretsLike {
  get(options: { service: string; name: string }): Promise<string | null>;
  set(options: { service: string; name: string; value: string }): Promise<void>;
  delete(options: { service: string; name: string }): Promise<boolean>;
}

const KEYCHAIN_UNAVAILABLE_PATTERNS = [
  /secret\s*service/i,
  /dbus/i,
  /d-bus/i,
  /libsecret/i,
  /no\s+keychain/i,
  /not\s+available/i,
  /not\s+supported/i,
  /cannot\s+autolaunch/i,
  /org\.freedesktop\.secrets/i,
];

/**
 * Production TokenStore backed by `Bun.secrets` (macOS Keychain, Windows Credential Manager,
 * libsecret on Linux). Never writes tokens to disk.
 */
export class BunSecretsTokenStore implements TokenStore {
  constructor(
    private readonly secrets: BunSecretsLike | undefined = (
      Bun as unknown as { secrets?: BunSecretsLike }
    ).secrets,
  ) {}

  async get(): Promise<string | undefined> {
    const secrets = this.requireSecrets();
    try {
      const value = await secrets.get({ service: KEYCHAIN_SERVICE, name: KEYCHAIN_ACCOUNT });
      return value ?? undefined;
    } catch (error) {
      throw classifyKeychainError(error);
    }
  }

  async set(token: string): Promise<void> {
    const secrets = this.requireSecrets();
    try {
      await secrets.set({
        service: KEYCHAIN_SERVICE,
        name: KEYCHAIN_ACCOUNT,
        value: token,
      });
    } catch (error) {
      throw classifyKeychainError(error);
    }
  }

  async delete(): Promise<boolean> {
    const secrets = this.requireSecrets();
    try {
      return await secrets.delete({ service: KEYCHAIN_SERVICE, name: KEYCHAIN_ACCOUNT });
    } catch (error) {
      throw classifyKeychainError(error);
    }
  }

  private requireSecrets(): BunSecretsLike {
    if (this.secrets === undefined) {
      throw new KeychainUnavailableError("Bun.secrets is not available in this runtime.");
    }
    return this.secrets;
  }
}

function classifyKeychainError(error: unknown): KeychainUnavailableError | KeychainAccessError {
  if (error instanceof KeychainUnavailableError || error instanceof KeychainAccessError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (KEYCHAIN_UNAVAILABLE_PATTERNS.some((pattern) => pattern.test(message))) {
    return new KeychainUnavailableError(`OS keychain is unavailable: ${message}`, error);
  }
  return new KeychainAccessError(`OS keychain access failed: ${message}`, error);
}
