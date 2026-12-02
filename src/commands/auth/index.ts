import { getSpaceResponseSchema } from "@capacities/api";
import { z } from "zod";
import { CapacitiesHttpClient, resolveApiBaseUrl } from "../../api/client";
import { API_ROUTES } from "../../api/routes";
import {
  createKeychainUnavailableCliError,
  KeychainAccessError,
  KeychainUnavailableError,
  requireToken,
} from "../../auth/token-store";
import { type AnyCommandDefinition, defineCommand } from "../../cli/command";
import { CliError } from "../../core/errors";
import { formatFields } from "../../core/style";
import { CLI_VERSION } from "../../version";

const AUTH_LOGIN_STDIN_IDLE_TIMEOUT_MS = 5_000;

const spaceSummarySchema = getSpaceResponseSchema.pick({
  id: true,
  title: true,
});

const authLoginOutputSchema = z.object({
  changed: z.boolean(),
  space: spaceSummarySchema,
});

const authLogoutOutputSchema = z.object({
  changed: z.boolean(),
});

const authStatusOutputSchema = z.object({
  source: z.enum(["env", "keychain"]),
  space: spaceSummarySchema,
});

export const authLoginCommand = defineCommand({
  path: ["auth", "login"],
  summary: "Verify and store a Capacities API token in the OS keychain.",
  description:
    "Use this command to save your personal Capacities API token in the OS keychain so you do not need to export CAPACITIES_API_TOKEN in every shell. Reads from standard input when piped (failing fast if stdin stays idle), or prompts without echoing in a terminal. The token is verified against GET /space before being stored.",
  effect: "write",
  idempotent: true,
  supportsDryRun: false,
  examples: [
    {
      command: 'echo "$TOKEN" | capacities auth login --json',
      description: "Pipe a token from standard input and verify it before storing.",
    },
    {
      command: "capacities auth login --pretty",
      description: "Enter a token interactively without echoing it.",
    },
  ],
  environment: [
    {
      name: "CAPACITIES_API_TOKEN",
      description: "If set, takes precedence over the token stored in the keychain.",
    },
    {
      name: "CAPACITIES_API_URL",
      description: "Optional HTTPS base URL override for the Capacities API.",
    },
  ],
  input: z.object({}),
  output: authLoginOutputSchema,
  renderText(data, style) {
    return formatFields(
      [
        [
          "Status",
          data.changed ? "Stored token in OS keychain" : "Token already stored in OS keychain",
        ],
        ["Space", data.space.title],
        ["Space ID", data.space.id],
      ],
      style,
    );
  },
  async run(_input, context) {
    let rawToken: string;
    if (context.runtime.stdin.isTTY) {
      if (!context.runtime.stderr.isTTY) {
        throw new CliError(
          "usage_error",
          "Cannot prompt interactively for a token when standard error is not a terminal.",
          {
            hint: 'Pipe the token on standard input instead, for example `printf "%s\\n" "$TOKEN" | capacities auth login`, or set CAPACITIES_API_TOKEN.',
          },
        );
      }
      rawToken = await context.runtime.stdin.readSecret(
        "Capacities API token: ",
        context.runtime.stderr,
      );
    } else {
      rawToken = await context.runtime.stdin.readAll({
        idleTimeoutMs: AUTH_LOGIN_STDIN_IDLE_TIMEOUT_MS,
      });
    }

    const token = rawToken.trim();
    if (token === "") {
      throw new CliError("invalid_input", "No API token was provided.", {
        hint: 'Pipe a token to standard input (for example `echo "$TOKEN" | capacities auth login`) or run interactively in a terminal.',
      });
    }

    // Register immediately so even a malformed or non-standard token can never leak in output.
    context.output.registerSecret(token);

    const client = new CapacitiesHttpClient({
      token,
      version: CLI_VERSION,
      timeoutMs: context.timeoutMs,
      baseUrl: resolveApiBaseUrl(context.runtime.env),
      fetch: context.runtime.fetch,
      onWarning: (warning) => context.output.warning(warning),
    });

    const rawSpace = await client.callRoute(API_ROUTES.spaceGet);
    const parsedSpace = spaceSummarySchema.safeParse(rawSpace);
    if (!parsedSpace.success) {
      throw new CliError(
        "api_error",
        "Capacities API returned an unexpected space payload while verifying the token.",
        {
          hint: "Verify CAPACITIES_API_URL points to the Capacities API and retry.",
          details: { endpoint: "/space" },
        },
      );
    }
    const space = parsedSpace.data;

    let changed = true;
    try {
      const existing = await context.runtime.tokenStore.get();
      if (existing === token) {
        changed = false;
      } else {
        await context.runtime.tokenStore.set(token);
      }
    } catch (error) {
      if (error instanceof KeychainUnavailableError) {
        throw createKeychainUnavailableCliError(error);
      }
      if (error instanceof KeychainAccessError) {
        throw new CliError(
          "keychain_access_denied",
          `Could not store token in OS keychain: ${error.message}`,
          {
            hint: "Unlock your OS keychain and grant access, or set CAPACITIES_API_TOKEN instead.",
            details: { reason: error.message },
            cause: error,
          },
        );
      }
      throw error;
    }

    const envToken = context.runtime.env.CAPACITIES_API_TOKEN?.trim();
    if (envToken !== undefined && envToken !== "") {
      context.output.warning({
        code: "env_token_overrides_keychain",
        message:
          "CAPACITIES_API_TOKEN is set in your environment and takes precedence over the stored keychain token.",
      });
    }

    return {
      changed,
      space: {
        id: space.id,
        title: space.title,
      },
    };
  },
});

export const authLogoutCommand = defineCommand({
  path: ["auth", "logout"],
  summary: "Remove the stored Capacities API token from the OS keychain.",
  description:
    "Use this command to delete the saved API token from the OS keychain. Succeeds with changed: false when no token is stored. Does not unset CAPACITIES_API_TOKEN in your shell.",
  effect: "write",
  idempotent: true,
  supportsDryRun: false,
  examples: [
    {
      command: "capacities auth logout --json",
      description: "Remove the stored token and report whether one existed.",
    },
  ],
  input: z.object({}),
  output: authLogoutOutputSchema,
  renderText(data) {
    return data.changed ? "Removed stored API token." : "No API token was stored.";
  },
  async run(_input, context) {
    try {
      const removed = await context.runtime.tokenStore.delete();
      return { changed: removed };
    } catch (error) {
      if (error instanceof KeychainUnavailableError) {
        throw createKeychainUnavailableCliError(error);
      }
      if (error instanceof KeychainAccessError) {
        throw new CliError(
          "keychain_access_denied",
          `Could not remove token from OS keychain: ${error.message}`,
          {
            hint: "Unlock your OS keychain and retry.",
            details: { reason: error.message },
            cause: error,
          },
        );
      }
      throw error;
    }
  },
});

export const authStatusCommand = defineCommand({
  path: ["auth", "status"],
  summary: "Check the active token source and verify it against the Capacities API.",
  description:
    "Use this command to confirm which token source is active (env or keychain) and which Capacities space the token belongs to. Fails with exit code 3 when unauthenticated or when the API rejects the token.",
  effect: "read",
  idempotent: true,
  examples: [
    {
      command: "capacities auth status --json",
      description: "Report the active token source and verified space as JSON.",
    },
    {
      command: "capacities auth status --pretty",
      description: "Show authentication status in human-readable form.",
    },
  ],
  environment: [
    {
      name: "CAPACITIES_API_TOKEN",
      description: "API token checked before the OS keychain.",
    },
    {
      name: "CAPACITIES_API_URL",
      description: "Optional HTTPS base URL override for the Capacities API.",
    },
  ],
  input: z.object({}),
  output: authStatusOutputSchema,
  renderText(data, style) {
    return formatFields(
      [
        ["Source", data.source],
        ["Space", data.space.title],
        ["Space ID", data.space.id],
      ],
      style,
    );
  },
  async run(_input, context) {
    const resolved = await requireToken(
      context.runtime.env,
      context.runtime.tokenStore,
      (warning) => context.output.warning(warning),
    );
    context.output.registerSecret(resolved.token);

    const client = new CapacitiesHttpClient({
      token: resolved.token,
      version: CLI_VERSION,
      timeoutMs: context.timeoutMs,
      baseUrl: resolveApiBaseUrl(context.runtime.env),
      fetch: context.runtime.fetch,
      onWarning: (warning) => context.output.warning(warning),
    });

    const rawSpace = await client.callRoute(API_ROUTES.spaceGet);
    const parsedSpace = spaceSummarySchema.safeParse(rawSpace);
    if (!parsedSpace.success) {
      throw new CliError(
        "api_error",
        "Capacities API returned an unexpected space payload while verifying the token.",
        {
          hint: "Verify CAPACITIES_API_URL points to the Capacities API and retry.",
          details: { endpoint: "/space" },
        },
      );
    }
    const space = parsedSpace.data;

    return {
      source: resolved.source,
      space: {
        id: space.id,
        title: space.title,
      },
    };
  },
});

export const AUTH_COMMANDS: readonly AnyCommandDefinition[] = [
  authLoginCommand,
  authLogoutCommand,
  authStatusCommand,
];
