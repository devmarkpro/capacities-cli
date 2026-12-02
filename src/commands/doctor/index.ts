import { getSpaceResponseSchema, PUBLIC_API_VERSION } from "@capacities/api";
import { z } from "zod";
import {
  CapacitiesHttpClient,
  DEFAULT_CAPACITIES_API_URL,
  validateApiBaseUrl,
} from "../../api/client";
import { API_ROUTES } from "../../api/routes";
import { KeychainAccessError, KeychainUnavailableError } from "../../auth/token-store";
import {
  type AnyCommandDefinition,
  type CommandExecutionContext,
  defineCommand,
} from "../../cli/command";
import { NON_AFFILIATION_NOTICE } from "../../cli/constants";
import { type CliError, type NextStep, toCliError } from "../../core/errors";
import { maskUrlCredentials, maskUrlInString, maskUrlInValue } from "../../core/redact";
import { formatFields, type Style } from "../../core/style";
import { CLI_VERSION, SDK_VERSION } from "../../version";

const spaceSummarySchema = getSpaceResponseSchema.pick({
  id: true,
  title: true,
});

const doctorCheckStatusSchema = z.enum(["pass", "warn", "fail", "skipped"]);

const doctorCheckSchema = z.object({
  id: z.enum(["apiUrl", "keychain", "auth", "api"]),
  status: doctorCheckStatusSchema,
  message: z.string(),
  hint: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

const nextStepSchema = z.object({
  command: z.string(),
  description: z.string(),
});

const doctorInputSchema = z.object({
  checkApi: z.boolean().optional(),
});

const doctorOutputSchema = z.object({
  ok: z.boolean(),
  version: z.string(),
  apiVersion: z.string(),
  sdkVersion: z.string(),
  runtime: z.string(),
  platform: z.string(),
  apiUrl: z.object({
    value: z.string(),
    source: z.enum(["default", "env"]),
    valid: z.boolean(),
  }),
  keychain: z.object({
    status: z.enum(["available", "unavailable", "access_denied"]),
    hasToken: z.boolean().optional(),
  }),
  auth: z.object({
    source: z.enum(["env", "keychain", "none"]),
    tokenPrefix: z.string().optional(),
  }),
  api: z.object({
    checked: z.boolean(),
    reachable: z.boolean().optional(),
    space: spaceSummarySchema.optional(),
    errorCode: z.string().optional(),
    retryable: z.boolean().optional(),
    retryAfterSeconds: z.number().optional(),
  }),
  checks: z.array(doctorCheckSchema),
  nextSteps: z.array(nextStepSchema),
});

type DoctorOutput = z.output<typeof doctorOutputSchema>;
type DoctorCheck = z.output<typeof doctorCheckSchema>;

function formatTokenPrefix(token: string): string {
  return token.startsWith("cap-api-") ? "cap-api-***" : "***";
}

function addNextStep(steps: NextStep[], seen: Set<string>, step: NextStep): void {
  if (!seen.has(step.command)) {
    seen.add(step.command);
    steps.push(step);
  }
}

function formatCheckBadge(status: DoctorCheck["status"], style: Style): string {
  switch (status) {
    case "pass":
      return style.bold("[PASS]");
    case "warn":
      return style.yellow("[WARN]");
    case "fail":
      return style.red(style.bold("[FAIL]"));
    case "skipped":
      return style.dim("[SKIP]");
  }
}

function formatKeychainSummary(keychain: DoctorOutput["keychain"]): string {
  if (keychain.hasToken === undefined) {
    return keychain.status;
  }
  return `${keychain.status} (${keychain.hasToken ? "token stored" : "empty"})`;
}

function formatAuthSummary(auth: DoctorOutput["auth"]): string {
  if (auth.tokenPrefix === undefined) {
    return auth.source;
  }
  return `${auth.source} (${auth.tokenPrefix})`;
}

function formatApiSummary(api: DoctorOutput["api"]): string {
  if (!api.checked) {
    return "skipped (offline)";
  }
  if (api.reachable && api.space !== undefined) {
    return `reachable (${api.space.title})`;
  }
  return `unreachable (${api.errorCode ?? "error"})`;
}

function buildMaskedErrorCheckFields(
  cliError: CliError,
  rawUrl: string | undefined,
  maskedUrl: string,
): {
  readonly message: string;
  readonly hint?: string;
  readonly details?: Record<string, unknown>;
} {
  return {
    message: maskUrlInString(cliError.message, rawUrl, maskedUrl),
    ...(cliError.hint !== undefined && {
      hint: maskUrlInString(cliError.hint, rawUrl, maskedUrl),
    }),
    ...(cliError.details !== undefined && {
      details: maskUrlInValue(cliError.details, rawUrl, maskedUrl) as Record<string, unknown>,
    }),
  };
}

function evaluateApiUrlCheck(
  rawApiUrlInput: string | undefined,
  checks: DoctorCheck[],
  nextSteps: NextStep[],
  seenSteps: Set<string>,
): {
  readonly apiUrlInfo: DoctorOutput["apiUrl"];
  readonly validatedApiUrl: string | undefined;
} {
  const rawApiUrl = rawApiUrlInput?.trim();
  if (rawApiUrl === undefined || rawApiUrl === "") {
    checks.push({
      id: "apiUrl",
      status: "pass",
      message: `Using default Capacities API URL (${DEFAULT_CAPACITIES_API_URL}).`,
    });
    return {
      validatedApiUrl: DEFAULT_CAPACITIES_API_URL,
      apiUrlInfo: {
        value: DEFAULT_CAPACITIES_API_URL,
        source: "default",
        valid: true,
      },
    };
  }

  const maskedRawUrl = maskUrlCredentials(rawApiUrl);
  try {
    const normalizedUrl = validateApiBaseUrl(rawApiUrl);
    const maskedNormalized = maskUrlCredentials(normalizedUrl);
    checks.push({
      id: "apiUrl",
      status: "pass",
      message: `Using CAPACITIES_API_URL from environment (${maskedNormalized}).`,
    });
    return {
      validatedApiUrl: normalizedUrl,
      apiUrlInfo: {
        value: maskedNormalized,
        source: "env",
        valid: true,
      },
    };
  } catch (error) {
    const cliError = toCliError(error);
    checks.push({
      id: "apiUrl",
      status: "fail",
      ...buildMaskedErrorCheckFields(cliError, rawApiUrl, maskedRawUrl),
    });
    addNextStep(nextSteps, seenSteps, {
      command: "capacities doctor",
      description:
        "Re-run after setting CAPACITIES_API_URL to a valid https:// URL (or http://localhost, http://127.0.0.1, or http://[::1] for local tests).",
    });
    return {
      validatedApiUrl: undefined,
      apiUrlInfo: {
        value: maskedRawUrl,
        source: "env",
        valid: false,
      },
    };
  }
}

async function evaluateKeychainCheck(
  context: CommandExecutionContext,
  envToken: string | undefined,
  checks: DoctorCheck[],
  nextSteps: NextStep[],
  seenSteps: Set<string>,
): Promise<{
  readonly keychainInfo: DoctorOutput["keychain"];
  readonly keychainToken: string | undefined;
}> {
  try {
    const stored = await context.runtime.tokenStore.get();
    const trimmed = stored?.trim();
    const keychainToken = trimmed !== undefined && trimmed !== "" ? trimmed : undefined;
    context.output.registerSecret(keychainToken);

    const hasToken = keychainToken !== undefined;
    checks.push({
      id: "keychain",
      status: "pass",
      message: hasToken
        ? "OS keychain is available and contains a stored token."
        : "OS keychain is available (no token stored).",
    });
    return {
      keychainInfo: { status: "available", hasToken },
      keychainToken,
    };
  } catch (error) {
    if (error instanceof KeychainUnavailableError) {
      checks.push({
        id: "keychain",
        status: "warn",
        message: "OS keychain is unavailable in this environment.",
        hint: "Set CAPACITIES_API_TOKEN for headless environments without an OS keychain.",
      });
      return { keychainInfo: { status: "unavailable" }, keychainToken: undefined };
    }
    if (error instanceof KeychainAccessError) {
      return recordKeychainAccessDenied(error, envToken, checks, nextSteps, seenSteps);
    }
    throw error;
  }
}

function recordKeychainAccessDenied(
  error: KeychainAccessError,
  envToken: string | undefined,
  checks: DoctorCheck[],
  nextSteps: NextStep[],
  seenSteps: Set<string>,
): {
  readonly keychainInfo: DoctorOutput["keychain"];
  readonly keychainToken: string | undefined;
} {
  if (envToken !== undefined) {
    checks.push({
      id: "keychain",
      status: "warn",
      message: `OS keychain access was denied (${error.message}), but CAPACITIES_API_TOKEN is set.`,
      hint: "Unlock your OS keychain if you want to store a token locally.",
    });
  } else {
    checks.push({
      id: "keychain",
      status: "fail",
      message: `OS keychain access was denied (${error.message}).`,
      hint: "Unlock your OS keychain and grant access, or set CAPACITIES_API_TOKEN.",
    });
    addNextStep(nextSteps, seenSteps, {
      command: "capacities auth login",
      description:
        "Unlock your OS keychain and store a Capacities API token, or set CAPACITIES_API_TOKEN.",
    });
  }
  return { keychainInfo: { status: "access_denied" }, keychainToken: undefined };
}

function evaluateAuthCheck(
  envToken: string | undefined,
  keychainToken: string | undefined,
  keychainInfo: DoctorOutput["keychain"],
  checks: DoctorCheck[],
  nextSteps: NextStep[],
  seenSteps: Set<string>,
): {
  readonly authInfo: DoctorOutput["auth"];
  readonly activeToken: string | undefined;
} {
  if (envToken !== undefined) {
    checks.push({
      id: "auth",
      status: "pass",
      message:
        keychainInfo.hasToken === true
          ? "Using CAPACITIES_API_TOKEN from environment (overrides stored keychain token)."
          : "Using CAPACITIES_API_TOKEN from environment.",
    });
    return {
      activeToken: envToken,
      authInfo: { source: "env", tokenPrefix: formatTokenPrefix(envToken) },
    };
  }

  if (keychainToken !== undefined) {
    checks.push({
      id: "auth",
      status: "pass",
      message: "Using API token stored in the OS keychain.",
    });
    return {
      activeToken: keychainToken,
      authInfo: { source: "keychain", tokenPrefix: formatTokenPrefix(keychainToken) },
    };
  }

  checks.push({
    id: "auth",
    status: "fail",
    message: "No Capacities API token is configured.",
    hint: "Set CAPACITIES_API_TOKEN or run `capacities auth login` to store a token in the OS keychain.",
  });
  addNextStep(nextSteps, seenSteps, {
    command: "capacities auth login",
    description:
      "Verify and store your Capacities API token in the OS keychain, or set CAPACITIES_API_TOKEN.",
  });
  return { activeToken: undefined, authInfo: { source: "none" } };
}

function appendApiFailureNextSteps(
  cliError: CliError,
  validatedApiUrl: string,
  maskedApiUrl: string,
  nextSteps: NextStep[],
  seenSteps: Set<string>,
): void {
  if (cliError.nextSteps !== undefined && cliError.nextSteps.length > 0) {
    for (const step of cliError.nextSteps) {
      addNextStep(nextSteps, seenSteps, {
        command: maskUrlInString(step.command, validatedApiUrl, maskedApiUrl),
        description: maskUrlInString(step.description, validatedApiUrl, maskedApiUrl),
      });
    }
    return;
  }
  if (cliError.code === "not_authenticated" || cliError.code === "scope_insufficient") {
    addNextStep(nextSteps, seenSteps, {
      command: "capacities auth login",
      description: "Replace the invalid or insufficient API token.",
    });
    return;
  }
  if (cliError.code === "network_error" || cliError.code === "timeout") {
    addNextStep(nextSteps, seenSteps, {
      command: "capacities doctor --check-api",
      description:
        "Check your internet connection and CAPACITIES_API_URL, then re-run live API diagnostics.",
    });
    return;
  }
  addNextStep(nextSteps, seenSteps, {
    command: "capacities doctor --check-api",
    description: "Re-run live API diagnostics once the issue is resolved.",
  });
}

function recordApiFailureCheck(
  error: unknown,
  validatedApiUrl: string,
  maskedApiUrl: string,
  checks: DoctorCheck[],
  nextSteps: NextStep[],
  seenSteps: Set<string>,
): DoctorOutput["api"] {
  const cliError = toCliError(error);
  const retryAfter = cliError.details?.retryAfterSeconds;
  const retryAfterSeconds = typeof retryAfter === "number" ? retryAfter : undefined;

  checks.push({
    id: "api",
    status: "fail",
    ...buildMaskedErrorCheckFields(cliError, validatedApiUrl, maskedApiUrl),
  });
  appendApiFailureNextSteps(cliError, validatedApiUrl, maskedApiUrl, nextSteps, seenSteps);

  return {
    checked: true,
    reachable: false,
    errorCode: cliError.code,
    retryable: cliError.retryable,
    ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
  };
}

async function evaluateLiveApiCheck(
  checkApi: boolean,
  context: CommandExecutionContext,
  validatedApiUrl: string | undefined,
  maskedApiUrl: string,
  activeToken: string | undefined,
  checks: DoctorCheck[],
  nextSteps: NextStep[],
  seenSteps: Set<string>,
): Promise<DoctorOutput["api"]> {
  if (!checkApi) {
    checks.push({
      id: "api",
      status: "skipped",
      message: "API reachability check skipped (offline mode).",
      hint: "Pass --check-api to verify live GET /space connectivity.",
    });
    return { checked: false };
  }

  if (validatedApiUrl === undefined || activeToken === undefined) {
    checks.push({
      id: "api",
      status: "skipped",
      message: "Skipped live API check because API URL or token prerequisites failed.",
      hint: "Fix the failing checks above, then re-run `capacities doctor --check-api`.",
    });
    return { checked: false };
  }

  const client = new CapacitiesHttpClient({
    token: activeToken,
    version: CLI_VERSION,
    timeoutMs: context.timeoutMs,
    baseUrl: validatedApiUrl,
    fetch: context.runtime.fetch,
    onWarning: (warning) =>
      context.output.warning({
        code: warning.code,
        message: maskUrlInString(warning.message, validatedApiUrl, maskedApiUrl),
      }),
  });

  try {
    const rawSpace = await client.callRoute(API_ROUTES.spaceGet);
    const parsedSpace = spaceSummarySchema.safeParse(rawSpace);
    if (!parsedSpace.success) {
      checks.push({
        id: "api",
        status: "fail",
        message: "Capacities API returned an unexpected /space payload.",
        hint: "Verify CAPACITIES_API_URL points to the Capacities API and retry.",
      });
      addNextStep(nextSteps, seenSteps, {
        command: "capacities doctor --check-api",
        description: "Re-run live API diagnostics after verifying CAPACITIES_API_URL.",
      });
      return {
        checked: true,
        reachable: false,
        errorCode: "api_error",
        retryable: false,
      };
    }

    const space = { id: parsedSpace.data.id, title: parsedSpace.data.title };
    checks.push({
      id: "api",
      status: "pass",
      message: `Capacities API is reachable and token is valid for space "${space.title}".`,
    });
    return {
      checked: true,
      reachable: true,
      space,
    };
  } catch (error) {
    return recordApiFailureCheck(
      error,
      validatedApiUrl,
      maskedApiUrl,
      checks,
      nextSteps,
      seenSteps,
    );
  }
}

export const doctorCommand = defineCommand({
  path: ["doctor"],
  summary: "Diagnose local CLI configuration, authentication and optional API connectivity.",
  description:
    "Use this command to verify CLI/SDK/API versions, CAPACITIES_API_URL validity, OS keychain availability and active token source offline. Pass --check-api to send a single read-only GET /space check against the Capacities API. Completes with exit code 0 and ok: false when any check fails.",
  effect: "read",
  idempotent: true,
  options: [
    {
      flags: "--check-api",
      name: "checkApi",
      description:
        "Verify live reachability with a single GET /space request when URL and token are valid.",
      type: "boolean",
      defaultValue: false,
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
  examples: [
    {
      command: "capacities doctor --json",
      description: "Run offline local setup diagnostics as JSON.",
    },
    {
      command: "capacities doctor --pretty",
      description: "Print a human-readable diagnostic checklist offline.",
    },
    {
      command: "capacities doctor --check-api --json",
      description: "Verify local setup and probe GET /space reachability once.",
    },
  ],
  input: doctorInputSchema,
  output: doctorOutputSchema,
  renderText(data, style) {
    const summary = formatFields(
      [
        ["Status", data.ok ? style.bold("OK") : style.red(style.bold("Issues found"))],
        ["Version", `${data.version} (SDK ${data.sdkVersion}, API ${data.apiVersion})`],
        ["Runtime", `${data.runtime} (${data.platform})`],
        [
          "API URL",
          `${data.apiUrl.value} (${data.apiUrl.source}, ${data.apiUrl.valid ? "valid" : "invalid"})`,
        ],
        ["Keychain", formatKeychainSummary(data.keychain)],
        ["Auth", formatAuthSummary(data.auth)],
        ["API", formatApiSummary(data.api)],
      ],
      style,
    );

    const lines: string[] = [summary, "", style.bold("Checks:")];
    for (const check of data.checks) {
      lines.push(`  ${formatCheckBadge(check.status, style)} ${check.id}: ${check.message}`);
      if (check.hint !== undefined) {
        lines.push(`         ${style.dim(`Hint: ${check.hint}`)}`);
      }
    }

    if (data.nextSteps.length > 0) {
      lines.push("", style.bold("Next steps:"));
      for (const step of data.nextSteps) {
        lines.push(`  ${style.cyan(step.command)}  ${style.dim(step.description)}`);
      }
    }

    lines.push("", style.dim(NON_AFFILIATION_NOTICE));
    return lines.join("\n");
  },
  async run(input, context) {
    const checks: DoctorCheck[] = [];
    const nextSteps: NextStep[] = [];
    const seenSteps = new Set<string>();

    const rawEnvToken = context.runtime.env.CAPACITIES_API_TOKEN?.trim();
    const envToken = rawEnvToken !== undefined && rawEnvToken !== "" ? rawEnvToken : undefined;
    context.output.registerSecret(envToken);

    const { apiUrlInfo, validatedApiUrl } = evaluateApiUrlCheck(
      context.runtime.env.CAPACITIES_API_URL,
      checks,
      nextSteps,
      seenSteps,
    );
    const { keychainInfo, keychainToken } = await evaluateKeychainCheck(
      context,
      envToken,
      checks,
      nextSteps,
      seenSteps,
    );
    const { authInfo, activeToken } = evaluateAuthCheck(
      envToken,
      keychainToken,
      keychainInfo,
      checks,
      nextSteps,
      seenSteps,
    );
    const apiInfo = await evaluateLiveApiCheck(
      input.checkApi === true,
      context,
      validatedApiUrl,
      apiUrlInfo.value,
      activeToken,
      checks,
      nextSteps,
      seenSteps,
    );

    const ok = checks.every((check) => check.status !== "fail");

    return {
      ok,
      version: CLI_VERSION,
      apiVersion: PUBLIC_API_VERSION,
      sdkVersion: SDK_VERSION,
      runtime: `bun ${Bun.version}`,
      platform: `${process.platform}-${process.arch}`,
      apiUrl: apiUrlInfo,
      keychain: keychainInfo,
      auth: authInfo,
      api: apiInfo,
      checks,
      nextSteps,
    };
  },
});

export const DOCTOR_COMMANDS: readonly AnyCommandDefinition[] = [doctorCommand];
