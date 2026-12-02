import { describe, expect, test } from "bun:test";
import { redactTokens, redactValue } from "./redact";

describe("redactTokens", () => {
  test("keeps only the public prefix of a token", () => {
    expect(redactTokens("Bearer cap-api-1lNgD7abc")).toBe("Bearer cap-api-***");
  });

  test("redacts every token in the text", () => {
    expect(redactTokens("cap-api-a and cap-api-b")).toBe("cap-api-*** and cap-api-***");
  });

  test("stops at JSON delimiters", () => {
    expect(redactTokens('{"t":"cap-api-abc","n":1}')).toBe('{"t":"cap-api-***","n":1}');
  });

  test("leaves text without tokens unchanged", () => {
    expect(redactTokens("no secrets here")).toBe("no secrets here");
  });
});

describe("redactValue", () => {
  test("redacts nested strings", () => {
    expect(redactValue({ a: ["cap-api-x"], b: { c: "cap-api-y" } })).toEqual({
      a: ["cap-api-***"],
      b: { c: "cap-api-***" },
    });
  });

  test("handles quotes, backslashes and newlines without breaking JSON serialization", () => {
    const input = {
      message: 'cap-api-secret" rejected\nline2',
      escaped: "cap-api-secret\\trailing",
      nested: { raw: 'quote "cap-api-abc\\" end' },
    };

    const redacted = redactValue(input);

    expect(redacted.message).toBe('cap-api-***" rejected\nline2');
    expect(redacted.escaped).toBe("cap-api-***\\trailing");
    expect(redacted.nested.raw).toBe('quote "cap-api-***\\" end');
    expect(JSON.parse(JSON.stringify(redacted))).toEqual(redacted);
  });

  test("preserves shared non-circular references, detects real cycles, and keeps __proto__ as data", () => {
    const shared = { id: 1, token: "cap-api-secret" };
    const dag = { a: shared, b: shared };
    expect(redactValue(dag)).toEqual({
      a: { id: 1, token: "cap-api-***" },
      b: { id: 1, token: "cap-api-***" },
    });

    const cyclic: Record<string, unknown> = { name: "root" };
    cyclic.self = cyclic;
    expect(redactValue(cyclic)).toEqual({ name: "root", self: "[Circular]" });

    const withProto = JSON.parse('{"__proto__":{"polluted":"cap-api-abc"},"ok":true}') as Record<
      string,
      unknown
    >;
    const redactedProto = redactValue(withProto);
    expect(Object.hasOwn(redactedProto, "__proto__")).toBeTrue();
    expect(Object.getPrototypeOf(redactedProto)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(redactedProto, "__proto__")?.value).toEqual({
      polluted: "cap-api-***",
    });
  });
});
