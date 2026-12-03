import { describe, expect, test } from "bun:test";
import { PUBLIC_API_VERSION } from "@capacities/api";
import { NON_AFFILIATION_NOTICE } from "../../src/cli/constants";
import { ExitCode } from "../../src/core/exit-codes";
import { SDK_VERSION } from "../../src/version";
import { EXPECTED_CLI_VERSION, runCliSubprocess } from "./runner";

describe("schema and version commands (subprocess e2e)", () => {
  test("capacities schema works offline and outputs a deterministic sorted manifest", async () => {
    const first = await runCliSubprocess({ argv: ["schema"] });
    const second = await runCliSubprocess({ argv: ["schema"] });

    expect(first.exitCode).toBe(ExitCode.Success);
    expect(first.stderr).toBe("");
    expect(first.stdout).toBe(second.stdout);

    const manifest = JSON.parse(first.stdout);
    expect(manifest.name).toBe("capacities");
    expect(manifest.version).toBe(EXPECTED_CLI_VERSION);
    expect(manifest.apiVersion).toBe(PUBLIC_API_VERSION);
    expect(manifest.notice).toBe(NON_AFFILIATION_NOTICE);
    expect(manifest.groups).toEqual([
      { name: "auth", summary: "Store, inspect and remove the Capacities API token." },
      { name: "object", summary: "Read, create, update, delete and capture Capacities objects." },
      { name: "objects", summary: "Search objects and list object summaries in the active space." },
      { name: "space", summary: "Read information about the space bound to the API token." },
    ]);
    expect(Array.isArray(manifest.globalOptions)).toBeTrue();
    expect(manifest.exitCodes).toHaveLength(10);
    expect(manifest.errorCodes.length).toBeGreaterThan(10);

    const names = manifest.commands.map((cmd: { name: string }) => cmd.name);
    expect(names).toEqual([...names].sort());
    expect(names).toEqual([
      "auth login",
      "auth logout",
      "auth status",
      "completion",
      "doctor",
      "object create",
      "object create-url",
      "object delete",
      "object get",
      "object update",
      "objects collection",
      "objects search",
      "objects structure",
      "objects tag",
      "objects time",
      "schema",
      "space get",
      "space structures",
      "version",
    ]);

    for (const command of manifest.commands) {
      expect(command.inputSchema).toBeObject();
      expect(command.outputSchema).toBeObject();
    }
  });

  test("capacities schema <command...> returns the manifest entry for one command", async () => {
    const result = await runCliSubprocess({ argv: ["schema", "space", "get"] });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    const entry = JSON.parse(result.stdout);
    expect(entry.name).toBe("space get");
    expect(entry.effect).toBe("read");
    expect(entry.idempotent).toBeTrue();
    expect(entry.outputSchema).toBeObject();
  });

  test("capacities schema <unknown> fails with exit code 2 and suggests closest commands", async () => {
    const result = await runCliSubprocess({ argv: ["schema", "space", "nope"] });

    expect(result.exitCode).toBe(ExitCode.Usage);
    expect(result.stdout).toBe("");
    const parsed = JSON.parse(result.stderr);
    expect(parsed.error.code).toBe("usage_error");
    expect(parsed.error.exitCode).toBe(ExitCode.Usage);
    expect(parsed.error.hint).toContain("space get");
    expect(
      parsed.error.nextSteps.some((s: { command: string }) => s.command.includes("space")),
    ).toBeTrue();
  });

  test("capacities --version prints plain semver followed by a newline", async () => {
    const result = await runCliSubprocess({ argv: ["--version"] });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(`${EXPECTED_CLI_VERSION}\n`);
  });

  test("capacities version --json returns version, apiVersion, sdkVersion, runtime and platform", async () => {
    const result = await runCliSubprocess({ argv: ["version", "--json"] });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    const data = JSON.parse(result.stdout);
    expect(data).toEqual({
      version: EXPECTED_CLI_VERSION,
      apiVersion: PUBLIC_API_VERSION,
      sdkVersion: SDK_VERSION,
      runtime: `bun ${Bun.version}`,
      platform: `${process.platform}-${process.arch}`,
    });
  });

  test("capacities version --pretty includes the non-affiliation notice", async () => {
    const result = await runCliSubprocess({ argv: ["version", "--pretty"] });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(EXPECTED_CLI_VERSION);
    expect(result.stdout).toContain(NON_AFFILIATION_NOTICE);
  });
});
