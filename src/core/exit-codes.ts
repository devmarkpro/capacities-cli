/**
 * Process exit codes. They are part of the public contract: agents branch on them, so a value
 * never changes meaning within a major version.
 */
export const ExitCode = {
  Success: 0,
  General: 1,
  Usage: 2,
  Auth: 3,
  NotFound: 4,
  RateLimited: 5,
  QuotaReached: 6,
  Network: 7,
  Server: 8,
  ConfirmationRequired: 9,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

export const EXIT_CODE_DESCRIPTIONS: Readonly<Record<ExitCode, string>> = {
  [ExitCode.Success]: "The command succeeded.",
  [ExitCode.General]: "A general or unexpected error.",
  [ExitCode.Usage]: "Invalid usage or invalid input. Fix the command and run it again.",
  [ExitCode.Auth]: "No token, an invalid token, or a token without the required scope.",
  [ExitCode.NotFound]: "The requested resource does not exist.",
  [ExitCode.RateLimited]: "The Capacities API rate limit was reached. Wait and retry.",
  [ExitCode.QuotaReached]: "The object creation quota of the space was reached.",
  [ExitCode.Network]: "The Capacities API could not be reached or did not answer in time.",
  [ExitCode.Server]: "The Capacities API reported a server error.",
  [ExitCode.ConfirmationRequired]:
    "A destructive command needs confirmation. Run it again with --yes.",
};
