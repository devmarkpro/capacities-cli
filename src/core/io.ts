/**
 * The process boundary, passed in explicitly so commands and tests never touch globals such as
 * `process.stdout` or `process.env` directly.
 */
export interface OutputStream {
  readonly isTTY: boolean;
  write(text: string): void;
}

export interface InputStream {
  readonly isTTY: boolean;
  /** Reads standard input to the end, optionally failing if no data arrives before `idleTimeoutMs`. */
  readAll(options?: { readonly idleTimeoutMs?: number }): Promise<string>;
  /** Reads one line without echoing it. Only valid when `isTTY` is true. */
  readSecret(prompt: string, echo: OutputStream): Promise<string>;
  /** Reads one line of visible input. Only valid when `isTTY` is true. */
  readLine(prompt: string, echo: OutputStream): Promise<string>;
}

export type Environment = Readonly<Record<string, string | undefined>>;
