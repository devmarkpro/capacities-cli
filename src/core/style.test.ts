import { describe, expect, test } from "bun:test";
import { createStyle, formatFields, formatTable } from "./style";

// biome-ignore lint/suspicious/noControlCharactersInRegex: checking ANSI SGR styling is the point
const ANSI_PATTERN = /\u001b\[[0-9;]*m/;

describe("createStyle", () => {
  test("returns identity helpers when color is disabled", () => {
    const style = createStyle(false);

    expect(style.bold("Title")).toBe("Title");
    expect(style.dim("Hint")).toBe("Hint");
    expect(style.red("Err")).toBe("Err");
    expect(style.yellow("Warn")).toBe("Warn");
    expect(style.cyan("Cmd")).toBe("Cmd");
  });

  test("wraps strings with ANSI SGR sequences when color is enabled", () => {
    const style = createStyle(true);

    expect(style.bold("Title")).toBe("\u001b[1mTitle\u001b[22m");
    expect(style.dim("Hint")).toBe("\u001b[2mHint\u001b[22m");
    expect(style.red("Err")).toBe("\u001b[31mErr\u001b[39m");
    expect(style.yellow("Warn")).toBe("\u001b[33mWarn\u001b[39m");
    expect(style.cyan("Cmd")).toBe("\u001b[36mCmd\u001b[39m");
  });
});

describe("formatTable", () => {
  test("aligns columns based on headers and longest row values without trailing spaces", () => {
    const style = createStyle(false);
    const rendered = formatTable(
      [
        { id: "1", title: "Alpha" },
        { id: "100", title: "Beta" },
      ],
      [
        { header: "ID", value: (row) => row.id },
        { header: "TITLE", value: (row) => row.title },
      ],
      style,
    );

    expect(rendered).toBe(["ID   TITLE", "1    Alpha", "100  Beta"].join("\n"));
    expect(rendered).not.toMatch(ANSI_PATTERN);
  });

  test("bolds only the header row when color is enabled", () => {
    const style = createStyle(true);
    const rendered = formatTable(
      [{ name: "space get", effect: "read" }],
      [
        { header: "COMMAND", value: (row) => row.name },
        { header: "EFFECT", value: (row) => row.effect },
      ],
      style,
    );

    const [header, row] = rendered.split("\n");
    expect(header).toBe("\u001b[1mCOMMAND    EFFECT\u001b[22m");
    expect(row).toBe("space get  read");
  });
});

describe("formatFields", () => {
  test("aligns field values to the widest label and dims labels when color is on", () => {
    const plain = formatFields(
      [
        ["ID", "123"],
        ["Collections", "2"],
      ],
      createStyle(false),
    );
    expect(plain).toBe(["ID           123", "Collections  2"].join("\n"));

    const colored = formatFields(
      [
        ["ID", "123"],
        ["Name", "Book"],
      ],
      createStyle(true),
    );
    expect(colored).toBe(
      ["\u001b[2mID  \u001b[22m  123", "\u001b[2mName\u001b[22m  Book"].join("\n"),
    );
  });
});
