/** Formats a command invocation with platform-appropriate argument quoting (POSIX or PowerShell). */
export function formatShellCommand(
  programName: string,
  argv: readonly string[],
  platform: NodeJS.Platform = process.platform,
): string {
  const quote = platform === "win32" ? quotePowerShellArg : quotePosixArg;
  return [programName, ...argv.map(quote)].join(" ");
}

function quotePosixArg(arg: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

/**
 * Quotes an argument for PowerShell using single-quoted verbatim strings (`'...'`), which prevent
 * `$var`, `$(...)`, backtick and `%ENV%` expansion. Doubles ASCII and typographic single quotes
 * (`'`, `‘`, `’`, `‚`, `‛`) because PowerShell treats all of them as single-quote delimiters.
 */
function quotePowerShellArg(arg: string): string {
  if (/^[A-Za-z0-9_+=:./-]+$/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&")}'`;
}
