import { describe, expect, test } from "bun:test";
import { validateRegistry } from "../cli/command";
import { COMMANDS } from "./index";

describe("registered command registry", () => {
  test("every registered command has summary, description, example, effect and input/output schemas", () => {
    expect(COMMANDS.length).toBeGreaterThan(0);
    expect(validateRegistry(COMMANDS)).toEqual([]);
  });
});
