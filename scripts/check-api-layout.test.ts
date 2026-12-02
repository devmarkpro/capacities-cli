import { afterEach, describe, expect, test } from "bun:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractSurface, readInstalledSurface } from "./check-api-drift";

const sourceDirectory = new URL("../node_modules/@capacities/api/", import.meta.url);
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function sdkInputs() {
  return {
    source: await Bun.file(new URL("dist/index.js", sourceDirectory)).text(),
    declarations: await Bun.file(new URL("dist/index.d.ts", sourceDirectory)).text(),
  };
}

describe("SDK package layout boundary", () => {
  test("rejects changed entrypoints even when stale index files remain unchanged", async () => {
    const directory = await mkdtemp(join(tmpdir(), "api-sdk-layout-"));
    directories.push(directory);
    await cp(sourceDirectory, directory, { recursive: true });
    const metadata = await Bun.file(join(directory, "package.json")).json();
    metadata.exports["."].import.default = "./dist/v2.js";
    await Bun.write(join(directory, "package.json"), JSON.stringify(metadata));
    const source = await Bun.file(join(directory, "dist/index.js")).text();
    await Bun.write(join(directory, "dist/v2.js"), source.replace('"/space": {', '"/v2/space": {'));

    await expect(readInstalledSurface(directory)).rejects.toThrow("entrypoint");
  });

  test.each([
    ["runtime dependency", 'import { sharedSchema } from "./shared.js";\n', ""],
    ["type-only dependency", "", 'import type { Shared } from "./shared.d.ts";\n'],
    ["runtime re-export", 'export { sharedSchema } from "./shared.js";\n', ""],
    ["declaration re-export", "", 'export { sharedSchema } from "./shared.d.ts";\n'],
    ["inline type import", "", 'type Shared = import("./shared.d.ts").Shared;\n'],
    ["reference directive", "", '/// <reference path="./shared.d.ts" />\n'],
    ["computed runtime import", 'const shared = import("./" + name);\n', ""],
    ["runtime require", 'const shared = require("./shared.js");\n', ""],
  ])(
    "rejects unsupported %s rather than hashing only index files",
    async (_name, runtime, types) => {
      const { source, declarations } = await sdkInputs();
      expect(() =>
        extractSurface(`${runtime}${source}`, `${types}${declarations}`, "1.2.0"),
      ).toThrow("SDK extraction failed");
    },
  );
});

describe("complete SDK contract and export extraction", () => {
  test("rejects aliased contract members created outside the contract literal", async () => {
    const { source, declarations } = await sdkInputs();
    const candidate = source.replace(
      '    "/space": {',
      '    "/space": {\n      post: extraPostContract,',
    );
    const alias = `var extraPostContract = defineContract({
  requestParams: void 0,
  requestBody: void 0,
  responseBody: getSpaceResponseSchema,
});
`;
    expect(() => extractSurface(alias + candidate, declarations, "1.2.0")).toThrow(
      "SDK extraction failed",
    );
  });

  test.each([
    ["group", "  ...extraGroups,\n"],
    ["path", "  space: {\n    ...extraPaths,\n"],
    ["method", '  space: {\n    "/space": {\n      ...extraMethods,\n'],
  ])("rejects %s spreads instead of refreshing a partial inventory", async (_name, replacement) => {
    const { source, declarations } = await sdkInputs();
    const candidate =
      _name === "group"
        ? source.replace("var publicApiContract = {", `var publicApiContract = {\n${replacement}`)
        : _name === "path"
          ? source.replace("  space: {\n", replacement)
          : source.replace('  space: {\n    "/space": {\n', replacement);
    expect(() => extractSurface(candidate, declarations, "1.2.0")).toThrow("SDK extraction failed");
  });

  test("rejects additional export blocks instead of omitting an added schema", async () => {
    const { source, declarations } = await sdkInputs();
    expect(() =>
      extractSurface(
        `${source}\nvar addedSchema = z.string();\nexport { addedSchema };\n`,
        `${declarations}\ndeclare const addedSchema: z.ZodString;\nexport { addedSchema };\n`,
        "1.2.0",
      ),
    ).toThrow("SDK extraction failed");
  });

  test("rejects duplicate empty path headers across contract groups", async () => {
    const { source, declarations } = await sdkInputs();
    const candidate = source.replace(
      "var publicApiContract = {",
      'var publicApiContract = {\n  duplicate: {\n    "/space": {\n    }\n  },',
    );
    expect(() => extractSurface(candidate, declarations, "1.2.0")).toThrow("duplicate");
  });

  test("does not use nested example fields to replace a missing contract field", async () => {
    const { source, declarations } = await sdkInputs();
    const candidate = source
      .replace("        responseBody: getSpaceResponseSchema,\n", "")
      .replace(
        "        responseExample: {\n",
        "        responseExample: {\n        responseBody: getSpaceResponseSchema,\n",
      );
    expect(() => extractSurface(candidate, declarations, "1.2.0")).toThrow("responseBody");
  });

  test("rejects duplicated contract schema fields", async () => {
    const { source, declarations } = await sdkInputs();
    const candidate = source.replace(
      "        responseBody: getSpaceResponseSchema,\n",
      "        responseBody: getSpaceResponseSchema,\n        responseBody: getSpaceStructuresResponseSchema,\n",
    );
    expect(() => extractSurface(candidate, declarations, "1.2.0")).toThrow("duplicate");
  });

  test("resolves a local runtime schema alias to its public export name", async () => {
    const { source, declarations } = await sdkInputs();
    const candidate = source
      .replaceAll("getSpaceResponseSchema", "getSpaceResponseSchema$1")
      .replace(
        "  getSpaceResponseSchema$1,\n",
        "  getSpaceResponseSchema$1 as getSpaceResponseSchema,\n",
      );
    expect(
      extractSurface(candidate, declarations, "1.2.0").routes["GET /space"]?.responseBody,
    ).toBe("getSpaceResponseSchema");
  });
});
