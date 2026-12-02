import { readFile } from "node:fs/promises";
import { CliError } from "../core/errors";
import type { InputStream, OutputStream } from "../core/io";
import type { Runtime, TokenStore } from "./runtime";

export interface ProcessWriteStreamLike {
  readonly isTTY?: boolean;
  write(text: string): unknown;
}

export interface ProcessStdinLike {
  readonly isTTY?: boolean;
  readonly isRaw?: boolean;
  setRawMode?: (mode: boolean) => unknown;
  setEncoding(encoding: BufferEncoding): unknown;
  resume(): unknown;
  pause(): unknown;
  on(event: "data", listener: (chunk: Buffer | string) => void): unknown;
  on(event: "end", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  off(event: "data", listener: (chunk: Buffer | string) => void): unknown;
  off(event: "end", listener: () => void): unknown;
  off(event: "error", listener: (error: Error) => void): unknown;
}

export function createProcessOutputStream(stream: ProcessWriteStreamLike): OutputStream {
  return {
    get isTTY() {
      return Boolean(stream.isTTY);
    },
    write(text: string) {
      stream.write(text);
    },
  };
}

export function createProcessInputStream(stdin: ProcessStdinLike = process.stdin): InputStream {
  return {
    get isTTY() {
      return Boolean(stdin.isTTY);
    },
    async readAll(options?: { readonly idleTimeoutMs?: number }): Promise<string> {
      return readStreamToEnd(stdin, options?.idleTimeoutMs);
    },
    async readLine(prompt: string, echo: OutputStream): Promise<string> {
      echo.write(prompt);
      return readSingleLine(stdin, { mask: false, echo });
    },
    async readSecret(prompt: string, echo: OutputStream): Promise<string> {
      echo.write(prompt);
      return readSingleLine(stdin, { mask: true, echo });
    },
  };
}

function readStreamToEnd(stdin: ProcessStdinLike, idleTimeoutMs?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: string[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;

    const resetTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (idleTimeoutMs !== undefined && idleTimeoutMs > 0) {
        timer = setTimeout(() => {
          cleanup();
          reject(
            new CliError("invalid_input", "Timed out waiting for input on standard input.", {
              hint: 'Pipe input directly and close standard input (for example `printf "%s\\n" "$TOKEN" | capacities auth login`) or set CAPACITIES_API_TOKEN.',
              details: { idleTimeoutMs },
            }),
          );
        }, idleTimeoutMs);
      }
    };

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      stdin.off("data", onData);
      stdin.off("end", onEnd);
      stdin.off("error", onError);
      stdin.pause();
    };

    const onData = (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
      resetTimer();
    };

    const onEnd = () => {
      cleanup();
      resolve(chunks.join(""));
    };

    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    stdin.setEncoding("utf8");
    resetTimer();
    stdin.resume();
    stdin.on("data", onData);
    stdin.on("end", onEnd);
    stdin.on("error", onError);
  });
}

function readSingleLine(
  stdin: ProcessStdinLike,
  options: { mask: boolean; echo: OutputStream },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const wasRaw = Boolean(stdin.isRaw);
    const useRaw = options.mask && typeof stdin.setRawMode === "function" && Boolean(stdin.isTTY);

    if (useRaw) {
      stdin.setRawMode?.(true);
    }
    stdin.resume();

    let buffer = "";
    let inEscape = false;

    const cleanup = () => {
      stdin.off("data", onData);
      stdin.off("error", onError);
      stdin.off("end", onEnd);
      if (useRaw) {
        stdin.setRawMode?.(wasRaw);
      }
      stdin.pause();
    };

    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    const onEnd = () => {
      cleanup();
      resolve(buffer);
    };

    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (!useRaw) {
        const newlineIndex = text.search(/\r?\n/);
        if (newlineIndex !== -1) {
          buffer += text.slice(0, newlineIndex);
          cleanup();
          resolve(buffer);
          return;
        }
        buffer += text;
        return;
      }

      for (const ch of text) {
        if (inEscape) {
          // Consume CSI/bracketed-paste escape sequences until their final byte (@ through ~).
          if (ch >= "@" && ch <= "~" && ch !== "[") {
            inEscape = false;
          }
          continue;
        }
        if (ch === "\u001b") {
          inEscape = true;
          continue;
        }
        if (ch === "\u0003") {
          // Ctrl+C
          cleanup();
          options.echo.write("\n");
          reject(
            new CliError("usage_error", "Input cancelled by user.", {
              hint: "Re-run the command or set CAPACITIES_API_TOKEN.",
            }),
          );
          return;
        }
        if (ch === "\u0004") {
          // Ctrl+D (EOF)
          cleanup();
          options.echo.write("\n");
          resolve(buffer);
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          options.echo.write("\n");
          resolve(buffer);
          return;
        }
        if (ch === "\u007F" || ch === "\b") {
          buffer = buffer.slice(0, -1);
          continue;
        }
        buffer += ch;
      }
    };

    stdin.on("data", onData);
    stdin.on("error", onError);
    stdin.on("end", onEnd);
  });
}

export function createProcessRuntime(
  tokenStore: TokenStore,
  streams?: {
    readonly stdout?: ProcessWriteStreamLike;
    readonly stderr?: ProcessWriteStreamLike;
    readonly stdin?: ProcessStdinLike;
  },
): Runtime {
  return {
    env: process.env,
    stdout: createProcessOutputStream(streams?.stdout ?? process.stdout),
    stderr: createProcessOutputStream(streams?.stderr ?? process.stderr),
    stdin: createProcessInputStream(streams?.stdin ?? process.stdin),
    fetch,
    tokenStore,
    readFile: (path: string) => readFile(path, "utf8"),
  };
}
