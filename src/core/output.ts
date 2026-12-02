import type { OutputMode } from "./context";
import type { CliError } from "./errors";
import type { OutputStream } from "./io";
import { redactTokens, redactValue } from "./redact";
import { sanitizeTerminalText, sanitizeTerminalValue } from "./sanitize";
import type { Style } from "./style";

export interface Warning {
  readonly code: string;
  readonly message: string;
}

export type TextRenderer<T> = (data: T, style: Style) => string;

/**
 * Writes results to stdout and diagnostics to stderr in the selected output mode.
 * It is the only place that writes to the streams, which keeps the stdout and stderr
 * contract in the cli-output spec in one place.
 */
export class Output {
  private readonly registeredSecrets = new Set<string>();

  constructor(
    private readonly mode: OutputMode,
    private readonly stdout: OutputStream,
    private readonly stderr: OutputStream,
    private readonly stdoutStyle: Style,
    private readonly stderrStyle: Style,
    private readonly resultMode: OutputMode = mode,
  ) {}

  /**
   * Registers an exact runtime secret (such as a resolved API token or login input) so it is
   * redacted from every stdout/stderr write even if it does not match the `cap-api-` pattern.
   */
  registerSecret(secret: string | undefined): void {
    const trimmed = secret?.trim();
    if (trimmed !== undefined && trimmed !== "") {
      this.registeredSecrets.add(trimmed);
    }
  }

  private getSecrets(): string[] {
    // Redact longer secrets first so a shorter substring cannot partially mask a longer token.
    return [...this.registeredSecrets].sort((a, b) => b.length - a.length);
  }

  result<T>(data: T, renderText?: TextRenderer<T>): void {
    const secrets = this.getSecrets();
    const redacted = redactValue(data, secrets);
    if (this.resultMode === "text") {
      const safeForTerminal = sanitizeTerminalValue(redacted);
      const text = renderText
        ? redactTokens(renderText(safeForTerminal, this.stdoutStyle), secrets)
        : (JSON.stringify(safeForTerminal, null, 2) ?? "null");
      this.stdout.write(ensureTrailingNewline(text));
      return;
    }
    this.stdout.write(`${JSON.stringify(redacted) ?? "null"}\n`);
  }

  /** Writes one item of a streamed collection as one NDJSON line. */
  item<T>(data: T): void {
    const redacted = redactValue(data, this.getSecrets());
    this.stdout.write(`${JSON.stringify(redacted) ?? "null"}\n`);
  }

  warning(warning: Warning): void {
    const safe = redactValue(warning, this.getSecrets());
    if (this.mode === "text") {
      const message = sanitizeTerminalText(safe.message);
      this.stderr.write(`${this.stderrStyle.yellow("Warning:")} ${message}\n`);
      return;
    }
    this.stderr.write(`${JSON.stringify({ warning: safe })}\n`);
  }

  error(error: CliError): void {
    const secrets = this.getSecrets();
    const payload = redactValue(error.toPayload(), secrets);
    if (this.mode !== "text") {
      this.stderr.write(`${JSON.stringify({ error: payload })}\n`);
      return;
    }

    const style = this.stderrStyle;
    const code = sanitizeTerminalText(payload.code);
    const message = sanitizeTerminalText(payload.message);
    const lines = [`${style.red(style.bold("Error"))} (${code}): ${message}`];
    if (payload.hint !== undefined) {
      lines.push(`${style.bold("Hint:")} ${sanitizeTerminalText(payload.hint)}`);
    }
    if (payload.nextSteps !== undefined) {
      lines.push(style.bold("Next steps:"));
      for (const step of payload.nextSteps) {
        lines.push(
          `  ${style.cyan(sanitizeTerminalText(step.command))}  ${style.dim(sanitizeTerminalText(step.description))}`,
        );
      }
    }
    this.stderr.write(`${redactTokens(lines.join("\n"), secrets)}\n`);
  }
}

function ensureTrailingNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}
