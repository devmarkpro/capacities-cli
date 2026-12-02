import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryTokenStore } from "../auth/token-store";
import { CliError } from "../core/errors";
import {
  createProcessInputStream,
  createProcessOutputStream,
  createProcessRuntime,
  type ProcessStdinLike,
} from "./process-runtime";

class MockStdin extends EventEmitter implements ProcessStdinLike {
  isTTY: boolean;
  isRaw: boolean;
  rawHistory: boolean[] = [];
  resumed = 0;
  paused = 0;
  encoding?: BufferEncoding;

  constructor(options: { isTTY?: boolean; isRaw?: boolean } = {}) {
    super();
    this.isTTY = options.isTTY ?? false;
    this.isRaw = options.isRaw ?? false;
  }

  setRawMode = (mode: boolean) => {
    this.isRaw = mode;
    this.rawHistory.push(mode);
  };

  setEncoding(encoding: BufferEncoding) {
    this.encoding = encoding;
  }

  resume() {
    this.resumed++;
  }

  pause() {
    this.paused++;
  }
}

function createEcho() {
  const chunks: string[] = [];
  return {
    stream: createProcessOutputStream({
      isTTY: true,
      write: (text: string) => chunks.push(text),
    }),
    text: () => chunks.join(""),
  };
}

describe("createProcessOutputStream and createProcessRuntime", () => {
  test("reflects TTY state, writes text, and reads files from disk", async () => {
    const outChunks: string[] = [];
    const errChunks: string[] = [];
    const tokenStore = new MemoryTokenStore("cap-api-test");
    const stdin = new MockStdin({ isTTY: true });
    const runtime = createProcessRuntime(tokenStore, {
      stdout: { isTTY: true, write: (text) => outChunks.push(text) },
      stderr: { isTTY: false, write: (text) => errChunks.push(text) },
      stdin,
    });

    expect(runtime.stdout.isTTY).toBe(true);
    expect(runtime.stderr.isTTY).toBe(false);
    expect(runtime.stdin.isTTY).toBe(true);
    expect(await runtime.tokenStore.get()).toBe("cap-api-test");

    runtime.stdout.write("hello");
    runtime.stderr.write("warn");
    expect(outChunks.join("")).toBe("hello");
    expect(errChunks.join("")).toBe("warn");

    const dir = await mkdtemp(join(tmpdir(), "capacities-runtime-"));
    try {
      const filePath = join(dir, "sample.json");
      await writeFile(filePath, '{"ok":true}', "utf8");
      expect(await runtime.readFile(filePath)).toBe('{"ok":true}');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("createProcessInputStream", () => {
  test("readAll collects string and Buffer chunks until end and forwards stream errors", async () => {
    const stdin = new MockStdin();
    const input = createProcessInputStream(stdin);

    const pending = input.readAll({ idleTimeoutMs: 500 });
    stdin.emit("data", "part-1-");
    stdin.emit("data", Buffer.from("part-2", "utf8"));
    stdin.emit("end");

    expect(await pending).toBe("part-1-part-2");
    expect(stdin.encoding).toBe("utf8");
    expect(stdin.paused).toBe(1);

    const errStdin = new MockStdin();
    const errInput = createProcessInputStream(errStdin);
    const failed = errInput.readAll();
    errStdin.emit("error", new Error("broken pipe"));
    await expect(failed).rejects.toThrow("broken pipe");
  });

  test("readAll rejects with invalid_input when idle timeout expires", async () => {
    const stdin = new MockStdin();
    const input = createProcessInputStream(stdin);

    let caught: unknown;
    try {
      await input.readAll({ idleTimeoutMs: 20 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CliError);
    expect((caught as CliError).code).toBe("invalid_input");
    expect(stdin.paused).toBe(1);
  });

  test("readLine reads up to CRLF or EOF without raw mode", async () => {
    const stdin = new MockStdin({ isTTY: true });
    const echo = createEcho();
    const input = createProcessInputStream(stdin);

    const linePromise = input.readLine("Confirm: ", echo.stream);
    stdin.emit("data", "yes");
    stdin.emit("data", "\r\nignored");
    expect(await linePromise).toBe("yes");
    expect(echo.text()).toBe("Confirm: ");

    const eofStdin = new MockStdin({ isTTY: true });
    const eofPromise = createProcessInputStream(eofStdin).readLine("> ", createEcho().stream);
    eofStdin.emit("data", "partial");
    eofStdin.emit("end");
    expect(await eofPromise).toBe("partial");
  });

  test("readSecret handles raw-mode typing, backspace, escape sequences, Enter, Ctrl+D, and Ctrl+C", async () => {
    const stdin = new MockStdin({ isTTY: true, isRaw: false });
    const echo = createEcho();
    const input = createProcessInputStream(stdin);

    const enterPromise = input.readSecret("Token: ", echo.stream);
    stdin.emit("data", "ab\u007F"); // backspace deletes 'b'
    stdin.emit("data", "\u001b[200~"); // bracketed paste / CSI sequence ignored
    stdin.emit("data", "cd\b"); // \b deletes 'd'
    stdin.emit("data", "e\r");
    expect(await enterPromise).toBe("ace");
    expect(stdin.rawHistory).toEqual([true, false]);
    expect(echo.text()).toBe("Token: \n");

    const eofStdin = new MockStdin({ isTTY: true, isRaw: false });
    const eofPromise = createProcessInputStream(eofStdin).readSecret(
      "Token: ",
      createEcho().stream,
    );
    eofStdin.emit("data", "tok\u0004");
    expect(await eofPromise).toBe("tok");

    const cancelStdin = new MockStdin({ isTTY: true, isRaw: false });
    const cancelPromise = createProcessInputStream(cancelStdin).readSecret(
      "Token: ",
      createEcho().stream,
    );
    cancelStdin.emit("data", "secret\u0003");
    let cancelErr: unknown;
    try {
      await cancelPromise;
    } catch (error) {
      cancelErr = error;
    }
    expect(cancelErr).toBeInstanceOf(CliError);
    expect((cancelErr as CliError).code).toBe("usage_error");
    expect(cancelStdin.rawHistory).toEqual([true, false]);

    const errStdin = new MockStdin({ isTTY: true, isRaw: false });
    const errPromise = createProcessInputStream(errStdin).readSecret(
      "Token: ",
      createEcho().stream,
    );
    errStdin.emit("error", new Error("tty read failure"));
    await expect(errPromise).rejects.toThrow("tty read failure");
  });
});
