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
      {
        name: "blocks",
        summary:
          "Append blocks or Markdown to objects and daily notes, update blocks, and delete blocks.",
      },
      {
        name: "media",
        summary: "Upload local media files and manage pending multipart uploads.",
      },
      { name: "object", summary: "Read, create, update, delete and capture Capacities objects." },
      {
        name: "object markdown",
        summary: "Export, create, and update Capacities objects using Markdown.",
      },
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
      "blocks append",
      "blocks daily-note-append",
      "blocks delete",
      "blocks update",
      "completion",
      "doctor",
      "media abort",
      "media upload",
      "object create",
      "object create-url",
      "object delete",
      "object get",
      "object markdown create",
      "object markdown get",
      "object markdown update",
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

  test("capacities schema object markdown <subcommand> exposes accurate options and body schemas", async () => {
    const getResult = await runCliSubprocess({ argv: ["schema", "object", "markdown", "get"] });
    expect(getResult.exitCode).toBe(ExitCode.Success);
    const getEntry = JSON.parse(getResult.stdout);
    expect(getEntry.name).toBe("object markdown get");
    expect(getEntry.effect).toBe("read");
    expect(getEntry.idempotent).toBeTrue();
    expect(getEntry.options).toEqual([]);
    expect(Object.keys(getEntry.outputSchema.properties)).toEqual([
      "id",
      "structureId",
      "markdown",
    ]);

    const createResult = await runCliSubprocess({
      argv: ["schema", "object", "markdown", "create"],
    });
    expect(createResult.exitCode).toBe(ExitCode.Success);
    const createEntry = JSON.parse(createResult.stdout);
    expect(createEntry.name).toBe("object markdown create");
    expect(createEntry.effect).toBe("write");
    expect(createEntry.idempotent).toBeFalse();
    expect(createEntry.options.map((opt: { name: string }) => opt.name)).toEqual([
      "structureId",
      "markdown",
      "file",
      "data",
      "dryRun",
    ]);
    expect(Object.keys(createEntry.inputSchema.properties)).toEqual(["structureId", "markdown"]);

    const updateResult = await runCliSubprocess({
      argv: ["schema", "object", "markdown", "update"],
    });
    expect(updateResult.exitCode).toBe(ExitCode.Success);
    const updateEntry = JSON.parse(updateResult.stdout);
    expect(updateEntry.name).toBe("object markdown update");
    expect(updateEntry.effect).toBe("write");
    expect(updateEntry.idempotent).toBeTrue();
    expect(updateEntry.options.map((opt: { name: string }) => opt.name)).toEqual([
      "markdown",
      "file",
      "data",
      "dryRun",
    ]);
    expect(Object.keys(updateEntry.inputSchema.properties)).toEqual(["id", "markdown"]);
    expect(updateEntry.description).toContain("Body content after the frontmatter is ignored");
    expect(updateEntry.description).toContain("On a whiteboard, only title and tags are updated");
  });

  test("capacities schema blocks <subcommand> exposes accurate effects, options, and body schemas", async () => {
    const appendResult = await runCliSubprocess({ argv: ["schema", "blocks", "append"] });
    expect(appendResult.exitCode).toBe(ExitCode.Success);
    const appendEntry = JSON.parse(appendResult.stdout);
    expect(appendEntry.name).toBe("blocks append");
    expect(appendEntry.effect).toBe("write");
    expect(appendEntry.idempotent).toBeFalse();
    expect(appendEntry.options.map((opt: { name: string }) => opt.name)).toEqual([
      "propertyId",
      "parentBlockId",
      "position",
      "afterBlock",
      "markdown",
      "file",
      "data",
      "dryRun",
    ]);
    expect(Object.keys(appendEntry.inputSchema.properties)).toEqual([
      "id",
      "propertyId",
      "parentBlockId",
      "position",
      "blocks",
      "markdown",
    ]);
    expect(appendEntry.description).toContain("On a whiteboard");

    const dailyResult = await runCliSubprocess({
      argv: ["schema", "blocks", "daily-note-append"],
    });
    expect(dailyResult.exitCode).toBe(ExitCode.Success);
    const dailyEntry = JSON.parse(dailyResult.stdout);
    expect(dailyEntry.name).toBe("blocks daily-note-append");
    expect(dailyEntry.effect).toBe("write");
    expect(dailyEntry.idempotent).toBeFalse();
    expect(dailyEntry.options.map((opt: { flags: string }) => opt.flags)).toContain(
      "--no-timestamp",
    );
    expect(Object.keys(dailyEntry.outputSchema.properties)).toEqual([
      "changed",
      "queued",
      "date",
      "noTimeStamp",
    ]);

    const updateResult = await runCliSubprocess({ argv: ["schema", "blocks", "update"] });
    expect(updateResult.exitCode).toBe(ExitCode.Success);
    const updateEntry = JSON.parse(updateResult.stdout);
    expect(updateEntry.name).toBe("blocks update");
    expect(updateEntry.effect).toBe("write");
    expect(updateEntry.idempotent).toBeTrue();
    expect(Object.keys(updateEntry.inputSchema.properties)).toEqual([
      "id",
      "blockId",
      "propertyId",
      "block",
    ]);

    const deleteResult = await runCliSubprocess({ argv: ["schema", "blocks", "delete"] });
    expect(deleteResult.exitCode).toBe(ExitCode.Success);
    const deleteEntry = JSON.parse(deleteResult.stdout);
    expect(deleteEntry.name).toBe("blocks delete");
    expect(deleteEntry.effect).toBe("destructive");
    expect(deleteEntry.idempotent).toBeTrue();
    expect(deleteEntry.options.map((opt: { name: string }) => opt.name)).toEqual(["dryRun", "yes"]);
    expect(Object.keys(deleteEntry.inputSchema.properties)).toEqual(["objectId", "blockId"]);
  });

  test("capacities schema media <subcommand> exposes accurate effects, options, and schemas", async () => {
    const uploadResult = await runCliSubprocess({ argv: ["schema", "media", "upload"] });
    expect(uploadResult.exitCode).toBe(ExitCode.Success);
    expect(uploadResult.stderr).toBe("");
    const uploadEntry = JSON.parse(uploadResult.stdout);
    expect(uploadEntry.name).toBe("media upload");
    expect(uploadEntry.effect).toBe("write");
    expect(uploadEntry.idempotent).toBeFalse();
    expect(uploadEntry.options.map((opt: { name: string }) => opt.name)).toEqual([
      "title",
      "collection",
      "fileType",
      "fileName",
      "resume",
      "partSize",
      "startPart",
      "data",
      "dryRun",
    ]);
    expect(Object.keys(uploadEntry.inputSchema.properties)).toEqual([
      "file",
      "fileName",
      "fileType",
      "title",
      "collections",
      "resume",
      "partSize",
      "startPart",
    ]);
    expect(uploadEntry.description).toContain("20 requests/min");
    expect(uploadEntry.description).toContain("120 requests/min");
    expect(uploadEntry.description).toContain("keep the file unchanged until upload completes");

    const abortResult = await runCliSubprocess({ argv: ["schema", "media", "abort"] });
    expect(abortResult.exitCode).toBe(ExitCode.Success);
    expect(abortResult.stderr).toBe("");
    const abortEntry = JSON.parse(abortResult.stdout);
    expect(abortEntry.name).toBe("media abort");
    expect(abortEntry.effect).toBe("write");
    expect(abortEntry.idempotent).toBeTrue();
    expect(abortEntry.options.map((opt: { name: string }) => opt.name)).toEqual(["data", "dryRun"]);
    expect(Object.keys(abortEntry.inputSchema.properties)).toEqual(["id"]);
    expect(Object.keys(abortEntry.outputSchema.properties)).toEqual(["changed", "id", "aborted"]);

    const rootHelp = await runCliSubprocess({ argv: ["--help"] });
    expect(rootHelp.exitCode).toBe(ExitCode.Success);
    expect(rootHelp.stderr).toBe("");
    const normalizedRootHelp = rootHelp.stdout.replace(/\s+/g, " ");
    expect(normalizedRootHelp).toContain("media");
    expect(normalizedRootHelp).not.toContain("keep the file unchanged until upload completes");

    const uploadHelp = await runCliSubprocess({ argv: ["media", "upload", "--help"] });
    expect(uploadHelp.exitCode).toBe(ExitCode.Success);
    expect(uploadHelp.stderr).toBe("");
    const normalizedUploadHelp = uploadHelp.stdout.replace(/\s+/g, " ");
    expect(normalizedUploadHelp).toContain("120 requests/min");
    expect(normalizedUploadHelp).toContain("keep the file unchanged until upload completes");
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
