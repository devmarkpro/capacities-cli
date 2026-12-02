import { describe, expect, test } from "bun:test";
import { compareCodeUnits } from "./compare";

describe("compareCodeUnits", () => {
  test("returns negative, zero, and positive values using UTF-16 code-unit order", () => {
    expect(compareCodeUnits("a", "b")).toBe(-1);
    expect(compareCodeUnits("b", "a")).toBe(1);
    expect(compareCodeUnits("same", "same")).toBe(0);
  });

  test("sorts uppercase ASCII letters before lowercase deterministically", () => {
    expect(["b", "B", "a", "A"].sort(compareCodeUnits)).toEqual(["A", "B", "a", "b"]);
  });
});
