import { describe, expect, test } from "bun:test";
import { NON_AFFILIATION_NOTICE } from "../../src/cli/constants";
import { ExitCode } from "../../src/core/exit-codes";
import { runCliSubprocess } from "./runner";

describe("CLI subprocess smoke", () => {
  test("capacities --help prints discovery guidance and non-affiliation notice", async () => {
    const result = await runCliSubprocess({ argv: ["--help"] });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("capacities schema");
    expect(result.stdout).toContain(NON_AFFILIATION_NOTICE);
  });
});
