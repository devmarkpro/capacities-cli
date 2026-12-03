import { describe, expect, test } from "bun:test";
import type { OutputMode } from "./context";
import { CliError } from "./errors";
import { Output } from "./output";
import { createStyle } from "./style";

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ANSI escape codes is the point
const ANSI = /\u001b\[/;

function capture(isTTY = false) {
  const chunks: string[] = [];
  return {
    stream: { isTTY, write: (text: string) => chunks.push(text) },
    text: () => chunks.join(""),
  };
}

function createOutput(mode: OutputMode, color = false, resultMode?: OutputMode) {
  const stdout = capture(color);
  const stderr = capture(color);
  const output = new Output(
    mode,
    stdout.stream,
    stderr.stream,
    createStyle(color),
    createStyle(color),
    resultMode,
  );
  return { output, stdout, stderr };
}

describe("results", () => {
  test("JSON mode writes one compact JSON document and a newline", () => {
    const { output, stdout, stderr } = createOutput("json");

    output.result({ id: "1", title: "Notes" });

    expect(stdout.text()).toBe('{"id":"1","title":"Notes"}\n');
    expect(stderr.text()).toBe("");
  });

  test("text mode uses the renderer", () => {
    const { output, stdout } = createOutput("text");

    output.result({ title: "Notes" }, (data) => `Title: ${data.title}`);

    expect(stdout.text()).toBe("Title: Notes\n");
  });

  test("text mode without a renderer falls back to indented JSON", () => {
    const { output, stdout } = createOutput("text");

    output.result({ a: 1 });

    expect(stdout.text()).toBe('{\n  "a": 1\n}\n');
  });

  test("items are written as NDJSON lines", () => {
    const { output, stdout } = createOutput("ndjson");

    output.item({ n: 1 });
    output.item({ n: 2 });

    expect(stdout.text()).toBe('{"n":1}\n{"n":2}\n');
  });

  test("separate resultMode writes text to stdout while keeping JSON diagnostics and redaction on stderr", () => {
    const { output, stdout, stderr } = createOutput("json", false, "text");
    output.registerSecret("cap-api-secret123");

    output.warning({ code: "w", message: "Using cap-api-secret123" });
    output.result({ script: "echo cap-api-secret123" }, (data) => data.script);
    output.error(new CliError("usage_error", "Bad cap-api-secret123"));

    expect(stdout.text()).toBe("echo cap-api-***\n");
    const stderrLines = stderr.text().trimEnd().split("\n");
    expect(stderrLines).toHaveLength(2);
    expect(JSON.parse(stderrLines[0] ?? "")).toEqual({
      warning: { code: "w", message: "Using cap-api-***" },
    });
    expect(JSON.parse(stderrLines[1] ?? "").error.code).toBe("usage_error");
    expect(stderr.text()).not.toContain("secret123");
  });
});

describe("warnings", () => {
  test("JSON mode writes a warning object line to stderr only", () => {
    const { output, stdout, stderr } = createOutput("json");

    output.warning({ code: "some_warning", message: "Careful" });

    expect(stdout.text()).toBe("");
    expect(JSON.parse(stderr.text())).toEqual({
      warning: { code: "some_warning", message: "Careful" },
    });
  });

  test("text mode prefixes the warning", () => {
    const { output, stderr } = createOutput("text");

    output.warning({ code: "some_warning", message: "Careful" });

    expect(stderr.text()).toBe("Warning: Careful\n");
  });
});

describe("errors", () => {
  const error = new CliError("auth_required", "No API token is available.", {
    hint: "Set CAPACITIES_API_TOKEN.",
    nextSteps: [{ command: "capacities auth login", description: "Store a token." }],
  });

  test("JSON mode writes the envelope as the last stderr line and nothing to stdout", () => {
    const { output, stdout, stderr } = createOutput("json");

    output.warning({ code: "w", message: "first" });
    output.error(error);

    expect(stdout.text()).toBe("");
    const lastLine = stderr.text().trimEnd().split("\n").at(-1) ?? "";
    expect(JSON.parse(lastLine)).toEqual({ error: error.toPayload() });
  });

  test("text mode shows the code, message, hint and next steps without JSON", () => {
    const { output, stderr } = createOutput("text");

    output.error(error);

    expect(stderr.text()).toBe(
      [
        "Error (auth_required): No API token is available.",
        "Hint: Set CAPACITIES_API_TOKEN.",
        "Next steps:",
        "  capacities auth login  Store a token.",
        "",
      ].join("\n"),
    );
  });

  test.each<OutputMode>(["json", "text"])("%s mode redacts tokens", (mode) => {
    const { output, stderr } = createOutput(mode);

    output.error(
      new CliError("not_authenticated", "Rejected cap-api-secret123", {
        details: { echoed: "Bearer cap-api-secret123" },
      }),
    );
    output.warning({ code: "w", message: "token cap-api-secret123" });

    expect(stderr.text()).not.toContain("secret123");
    expect(stderr.text()).toContain("cap-api-***");
  });
});

describe("color", () => {
  test("no ANSI escape codes when color is off", () => {
    const { output, stdout, stderr } = createOutput("text", false);

    output.result({ title: "x" }, (data, style) => style.bold(data.title));
    output.error(new CliError("not_found", "Missing", { hint: "Check the id." }));

    expect(stdout.text()).not.toMatch(ANSI);
    expect(stderr.text()).not.toMatch(ANSI);
  });

  test("ANSI escape codes when color is on", () => {
    const { output, stdout } = createOutput("text", true);

    output.result({ title: "x" }, (data, style) => style.bold(data.title));

    expect(stdout.text()).toMatch(ANSI);
  });

  test("strips untrusted CSI and OSC escape sequences from API text in text mode", () => {
    const { output, stdout, stderr } = createOutput("text", false);
    const malicious =
      "\u001b[31mRed\u001b[0m \u001b]8;;https://evil.test\u0007click\u001b]8;;\u0007";

    output.result({ title: malicious }, (data) => `Title: ${data.title}`);
    output.warning({ code: "w", message: malicious });
    output.error(new CliError("api_error", malicious, { hint: malicious }));

    expect(stdout.text()).toBe("Title: Red click\n");
    expect(stdout.text()).not.toMatch(ANSI);
    expect(stderr.text()).not.toMatch(ANSI);
    expect(stderr.text()).not.toContain("\u001b");
  });

  test("redacts tokens in successful JSON, NDJSON and text results", () => {
    const jsonOut = createOutput("json");
    jsonOut.output.result({ title: "Leaked cap-api-secret123" });
    expect(jsonOut.stdout.text()).not.toContain("secret123");
    expect(jsonOut.stdout.text()).toContain("cap-api-***");

    const ndjsonOut = createOutput("ndjson");
    ndjsonOut.output.item({ title: "Streamed cap-api-secret456" });
    expect(ndjsonOut.stdout.text()).not.toContain("secret456");
    expect(ndjsonOut.stdout.text()).toContain("cap-api-***");

    const textOut = createOutput("text");
    textOut.output.result({ title: "Pretty cap-api-secret789" }, (data) => data.title);
    expect(textOut.stdout.text()).not.toContain("secret789");
    expect(textOut.stdout.text()).toContain("cap-api-***");
  });

  test("redacts explicitly registered non-standard secrets on stdout and stderr", () => {
    const out = createOutput("json");
    out.output.registerSecret("custom-raw-secret-999");

    out.output.result({ note: "token custom-raw-secret-999 leaked" });
    out.output.error(new CliError("not_authenticated", "Bad token custom-raw-secret-999"));

    expect(out.stdout.text()).not.toContain("custom-raw-secret-999");
    expect(out.stderr.text()).not.toContain("custom-raw-secret-999");
    expect(out.stdout.text()).toContain("***");
    expect(out.stderr.text()).toContain("***");
  });

  test("preserves shared non-circular references during text sanitization", () => {
    const shared = { label: "\u001b[31mItem\u001b[0m" };
    const { output, stdout } = createOutput("text", false);

    output.result(
      { first: shared, second: shared },
      (data) => `${data.first.label}/${data.second.label}`,
    );

    expect(stdout.text()).toBe("Item/Item\n");
  });
});
