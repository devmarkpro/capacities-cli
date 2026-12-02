import { describe, expect, test } from "bun:test";
import { sanitizeTerminalText, sanitizeTerminalValue } from "./sanitize";

describe("sanitizeTerminalText", () => {
  test("preserves clean text as-is including normal whitespace", () => {
    const input = "Line 1\tColumn\r\nLine 2";
    expect(sanitizeTerminalText(input)).toBe(input);
  });

  test("strips CSI, OSC (BEL and ST), DCS/SOS/PM/APC, two-byte ESC, and C1 CSI sequences", () => {
    const csi = "\u001b[31;1mRed\u001b[0m";
    const oscBel = "\u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007";
    const oscSt = "\u001b]0;Title\u001b\\safe";
    const dcs = "\u001bP1$qpayload\u001b\\after";
    const twoByte = "\u001bMc";
    const c1Csi = "\u009b2Jclear";

    expect(sanitizeTerminalText(csi)).toBe("Red");
    expect(sanitizeTerminalText(oscBel)).toBe("link");
    expect(sanitizeTerminalText(oscSt)).toBe("safe");
    expect(sanitizeTerminalText(dcs)).toBe("after");
    expect(sanitizeTerminalText(twoByte)).toBe("c");
    expect(sanitizeTerminalText(c1Csi)).toBe("clear");
  });

  test("strips unsafe C0, DEL, and C1 control characters and handles unterminated ESC sequences safely", () => {
    expect(sanitizeTerminalText("a\u0000b\u0008c\u000bd\u000ce\u001ff\u007fg\u009fh")).toBe(
      "abcdefgh",
    );
    expect(sanitizeTerminalText("trailing\u001b")).toBe("trailing");
    expect(sanitizeTerminalText("\u001b[12;34")).toBe("[12;34");
    expect(sanitizeTerminalText("\u001b[12;34 ")).toBe("[12;34 ");
    expect(sanitizeTerminalText("\u001b]12;34")).toBe("12;34");
    expect(sanitizeTerminalText("\u001b]12\u001b!34")).toBe("12!34");
    expect(sanitizeTerminalText("\u001bP12;34")).toBe("12;34");
    expect(sanitizeTerminalText("\u001bP12\u001b!34")).toBe("12!34");
    expect(sanitizeTerminalText("\u009b12;34")).toBe("12;34");
    expect(sanitizeTerminalText("\u001b?plain")).toBe("?plain");
    expect(sanitizeTerminalText("\u001b[31mcolor\u001b[0m tail")).toBe("color tail");
  });
});

describe("sanitizeTerminalValue", () => {
  test("sanitizes arrays, nested objects, and object keys while breaking circular references", () => {
    const circular: Record<string, unknown> = {
      "\u001b[31mkey\u001b[0m": ["\u001b[32mok\u001b[0m", 42, true, null],
    };
    circular.self = circular;

    const sanitized = sanitizeTerminalValue(circular) as Record<string, unknown>;
    expect(sanitized.key).toEqual(["ok", 42, true, null]);
    expect(sanitized.self).toBe("[Circular]");
  });
});
