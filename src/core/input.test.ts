import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { CliError } from "./errors";
import { identifier, mergeBody, readDataOption, readFileOrStdin, validateInput } from "./input";
import type { InputStream } from "./io";

function stdinWith(text: string): InputStream {
  return {
    isTTY: false,
    readAll: async () => text,
    readSecret: async () => {
      throw new Error("not a terminal");
    },
    readLine: async () => {
      throw new Error("not a terminal");
    },
  };
}

const files: Record<string, string> = { "body.json": '{"title":"From file"}' };
const readFile = async (path: string) => {
  const content = files[path];
  if (content === undefined) throw new Error("ENOENT: no such file");
  return content;
};

async function captureError(action: () => unknown): Promise<CliError> {
  try {
    await action();
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error("expected a CliError");
}

describe("readDataOption", () => {
  test("parses inline JSON", async () => {
    expect(await readDataOption('{"title":"Hello"}', stdinWith(""), readFile)).toEqual({
      title: "Hello",
    });
  });

  test("reads a file with @path", async () => {
    expect(await readDataOption("@body.json", stdinWith(""), readFile)).toEqual({
      title: "From file",
    });
  });

  test("reads standard input with -", async () => {
    expect(await readDataOption("-", stdinWith('{"title":"Piped"}'), readFile)).toEqual({
      title: "Piped",
    });
  });

  test("malformed JSON is invalid_input with exit code 2", async () => {
    const error = await captureError(() => readDataOption("{not json", stdinWith(""), readFile));

    expect(error.code).toBe("invalid_input");
    expect(error.exitCode).toBe(2);
  });

  test("a missing file is invalid_input naming the path", async () => {
    const error = await captureError(() =>
      readDataOption("@missing.json", stdinWith(""), readFile),
    );

    expect(error.code).toBe("invalid_input");
    expect(error.message).toContain("missing.json");
  });

  function neverReadStdin() {
    let called = false;
    const stdin: InputStream = {
      isTTY: false,
      readAll: async () => {
        called = true;
        throw new Error("stdin must not be read");
      },
      readSecret: async () => {
        throw new Error("not a terminal");
      },
      readLine: async () => {
        throw new Error("not a terminal");
      },
    };
    return { stdin, wasCalled: () => called };
  }

  test("reads a literal '-' file with @- without touching stdin", async () => {
    const { stdin, wasCalled } = neverReadStdin();
    const dashReadFile = async (path: string) => {
      if (path === "-") return '{"title":"Dash file"}';
      throw new Error("ENOENT: no such file");
    };

    expect(await readDataOption("@-", stdin, dashReadFile)).toEqual({
      title: "Dash file",
    });
    expect(wasCalled()).toBe(false);
  });

  test("a missing '-' file with @- fails with invalid_input without touching stdin", async () => {
    const { stdin, wasCalled } = neverReadStdin();
    const error = await captureError(() => readDataOption("@-", stdin, readFile));

    expect(wasCalled()).toBe(false);
    expect(error.code).toBe("invalid_input");
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain('"-"');
    expect(error.details).toMatchObject({ option: "--data", path: "-" });
  });
});

describe("readFileOrStdin", () => {
  test("reads raw text from a file path", async () => {
    expect(
      await readFileOrStdin(
        "note.md",
        stdinWith(""),
        async (path) => (path === "note.md" ? "# Hello\n" : Promise.reject(new Error("ENOENT"))),
        "--file",
      ),
    ).toBe("# Hello\n");
  });

  test("reads raw text from standard input when passed '-'", async () => {
    expect(await readFileOrStdin("-", stdinWith("# From stdin\n"), readFile, "--file")).toBe(
      "# From stdin\n",
    );
  });

  test("missing file fails with invalid_input naming the option and path", async () => {
    const error = await captureError(() =>
      readFileOrStdin("missing.md", stdinWith(""), readFile, "--file"),
    );

    expect(error.code).toBe("invalid_input");
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain("--file");
    expect(error.message).toContain("missing.md");
    expect(error.details).toMatchObject({ option: "--file", path: "missing.md" });
  });
});

describe("mergeBody", () => {
  test("adds flag values to the body", () => {
    expect(mergeBody({ title: "A" }, { collection: "c", unset: undefined })).toEqual({
      title: "A",
      collection: "c",
    });
  });

  test("a field set by a flag and by --data is a usage error naming the field", async () => {
    const error = await captureError(() => mergeBody({ title: "B" }, { title: "A" }));

    expect(error.code).toBe("usage_error");
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain('"title"');
  });

  test("a body that is not an object is invalid_input", async () => {
    const error = await captureError(() => mergeBody([1, 2], {}));

    expect(error.code).toBe("invalid_input");
  });
});

describe("validateInput", () => {
  const schema = z.object({
    title: z.string().min(1),
    color: z.enum(["red", "blue"]),
  });

  test("returns the parsed value", () => {
    expect(validateInput(schema, { title: "x", color: "red" })).toEqual({
      title: "x",
      color: "red",
    });
  });

  test("lists every invalid field in details.issues", async () => {
    const error = await captureError(() => validateInput(schema, { title: "", color: "green" }));

    expect(error.code).toBe("invalid_input");
    const issues = error.details?.issues as Array<{ path: string; message: string }>;
    expect(issues.map((issue) => issue.path)).toEqual(["title", "color"]);
  });

  test("an enum error lists the allowed values", async () => {
    const error = await captureError(() => validateInput(schema, { title: "x", color: "green" }));

    const issues = (error.details?.issues ?? []) as Array<{ message: string }>;
    const [issue] = issues;
    expect(issue).toBeDefined();
    expect(issue?.message ?? "").toContain("red");
    expect(issue?.message ?? "").toContain("blue");
  });
});

describe("identifier", () => {
  const objectId = identifier(z.uuid());

  test("accepts a valid UUID", () => {
    expect(objectId.parse("ac7abb59-b1fd-4102-b549-78e5443610ac")).toBe(
      "ac7abb59-b1fd-4102-b549-78e5443610ac",
    );
  });

  test.each([
    ["path traversal", "../space"],
    ["a slash", "abc/def"],
    ["a query delimiter", "abc?x=1"],
    ["a fragment delimiter", "abc#x"],
    ["percent encoding", "abc%2F"],
    ["a backslash", "abc\\def"],
    ["whitespace", "abc def"],
    ["a newline", "abc\ndef"],
    ["a zero-width space", "ac7abb59-b1fd-4102-b549-78e5443610ac\u200B"],
    ["a bidi override", "\u202Eac7abb59-b1fd-4102-b549-78e5443610ac"],
    ["a C1 control character", "abc\u0085"],
  ])("rejects %s", async (_label, value) => {
    const error = await captureError(() => validateInput(objectId, value));

    expect(error.code).toBe("invalid_input");
  });

  test("names the unsafe character rather than the format", async () => {
    const error = await captureError(() =>
      validateInput(objectId, "ac7abb59-b1fd-4102-b549-78e5443610ac\u200B"),
    );

    expect(error.message).toContain("U+200B");
  });

  test("rejects a value with the wrong format", async () => {
    const error = await captureError(() => validateInput(objectId, "not-a-uuid"));

    expect(error.code).toBe("invalid_input");
  });
});
