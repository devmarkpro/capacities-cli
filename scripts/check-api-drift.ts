import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { compareCodeUnits } from "../src/core/compare";
import { extractContractRoutes, sdkExtractionError as extractionError } from "./api-sdk-contract";

const routeSchema = z
  .object({
    requestParams: z.string().nullable(),
    requestBody: z.string().nullable(),
    responseBody: z.string().nullable(),
  })
  .strict();
const surfaceSchema = z
  .object({
    sdkVersion: z.string(),
    apiVersion: z.string(),
    routes: z.record(z.string(), routeSchema).refine((routes) => Object.keys(routes).length > 0),
    schemas: z.record(z.string(), z.string()).refine((schemas) => Object.keys(schemas).length > 0),
    runtimeHash: z.string(),
    declarationsHash: z.string(),
  })
  .strict();
const baselineSchema = surfaceSchema.extend({
  cliRoutes: z.record(
    z.string(),
    z
      .object({
        method: z.string(),
        path: z.string(),
        fixture: z.string().nullable(),
      })
      .strict(),
  ),
});

export type Surface = z.infer<typeof surfaceSchema>;
const BASELINE_PATH = fileURLToPath(new URL("./api-sdk-baseline.json", import.meta.url));

export const FIXTURE_BINDINGS: Record<string, string | null> = {
  spaceGet: "SPACE_FIXTURE",
  spaceStructures: "SPACE_STRUCTURES_FIXTURE",
  objectGet: "OBJECT_FIXTURE",
  objectCreate: "CREATED_OBJECT_FIXTURE",
  objectUpdate: "UPDATED_OBJECT_FIXTURE",
  objectDelete: null,
  objectCreateUrl: "URL_OBJECT_FIXTURE",
  mediaUploadInit: "MEDIA_UPLOAD_INIT_FIXTURE",
  mediaUploadPart: "MEDIA_UPLOAD_PART_FIXTURE",
  mediaUploadComplete: "MEDIA_OBJECT_FIXTURE",
  mediaUploadAbort: null,
  objectMarkdownGet: "OBJECT_MARKDOWN_FIXTURE",
  objectMarkdownCreate: "CREATED_OBJECT_MARKDOWN_FIXTURE",
  objectMarkdownUpdate: "UPDATED_OBJECT_MARKDOWN_FIXTURE",
  objectsSearch: "OBJECT_SEARCH_FIXTURE",
  objectsByStructure: "OBJECT_LIST_FIXTURE",
  objectsByTag: "OBJECT_LIST_FIXTURE",
  objectsByCollection: "OBJECT_LIST_FIXTURE",
  objectsByTime: "OBJECT_LIST_FIXTURE",
  blocksAppend: "APPENDED_BLOCKS_OBJECT_FIXTURE",
  blocksDailyNoteAppend: null,
  blocksUpdate: "UPDATED_BLOCK_OBJECT_FIXTURE",
  blocksDelete: "DELETED_BLOCK_OBJECT_FIXTURE",
};

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const RUNTIME_DEFINITION_START = /^(?:var|const|let|function|class) ([\w$]+)/;
const RUNTIME_DEFINITION_BOUNDARY = /^(?:var |const |let |function |class |import |export )/;
const DECL_DEFINITION_START = /^(?:declare (?:const|class|function|enum)|type|interface) ([\w$]+)/;
const DECL_DEFINITION_BOUNDARY = /^(?:declare |type |interface |import |export )/;

function collectDefinitions(
  source: string,
  startPattern: RegExp,
  boundaryPattern: RegExp,
): Map<string, string> {
  const definitions = new Map<string, string>();
  let currentName: string | undefined;
  let currentLines: string[] = [];

  const flush = () => {
    if (currentName === undefined) return;
    const body = currentLines.join("\n").trim();
    const previous = definitions.get(currentName);
    definitions.set(currentName, previous ? `${previous}\n${body}` : body);
    currentName = undefined;
    currentLines = [];
  };

  for (const line of source.split("\n")) {
    if (currentName !== undefined && boundaryPattern.test(line)) {
      flush();
    }
    if (currentName === undefined) {
      const match = startPattern.exec(line);
      if (match?.[1]) {
        currentName = match[1];
        currentLines.push(line);
      }
    } else {
      currentLines.push(line);
    }
  }
  flush();
  return definitions;
}

function parseExportAlias(entry: string): readonly [string, string] {
  const parts = entry.trim().split(/[\t \r\n]+/);
  if (parts.length === 1) {
    const name = parts[0] ?? "";
    return [name, name];
  }
  if (parts.length === 3 && parts[1] === "as") {
    return [parts[0] ?? "", parts[2] ?? ""];
  }
  return ["", ""];
}

function fingerprintDefinition(name: string, definitions: Map<string, string>): string {
  if (!definitions.has(name)) extractionError(`missing definition for ${name}`);
  const pending = [name];
  const included = new Map<string, string>();
  // Include named dependencies conservatively, including references in strings or comments.
  // Whole-file fingerprints below also catch definitions outside the adapter's known syntax.
  while (pending.length) {
    const current = pending.pop();
    if (!current || included.has(current)) continue;
    const definition = definitions.get(current);
    if (!definition) continue;
    included.set(current, definition);
    pending.push(...(definition.match(/[A-Za-z_$][\w$]*/g) ?? []));
  }
  return hash(
    JSON.stringify([...included].sort(([left], [right]) => compareCodeUnits(left, right))),
  );
}

export function extractSurface(source: string, declarations: string, version: string): Surface {
  const scan = (input: string, loader: "js" | "ts") => {
    try {
      return new Bun.Transpiler({ loader }).scan(input);
    } catch {
      return extractionError("invalid SDK module syntax");
    }
  };
  const runtimeScan = scan(source, "js");
  const typeScan = scan(declarations, "ts");
  const commentSpace = String.raw`(?:\s|/\*[\s\S]*?\*/|//[^\n]*(?:\n|$))*`;
  const dynamicImport = new RegExp(String.raw`\b(?:import|require)${commentSpace}\(`);
  const typeSpecifiers = [
    ...declarations.matchAll(new RegExp(String.raw`\bfrom${commentSpace}(["'])([^"']+)\1`, "g")),
  ];
  if (
    [...runtimeScan.imports, ...typeScan.imports].some(
      (entry) => entry.kind !== "import-statement" || entry.path !== "zod",
    ) ||
    typeSpecifiers.some((entry) => entry[2] !== "zod") ||
    dynamicImport.test(source) ||
    dynamicImport.test(declarations) ||
    /^[ \t]*\/\/\/[ \t]*<reference\b/m.test(declarations)
  ) {
    extractionError(
      "only bundled SDK files importing zod are supported; imported chunks or references require an adapter update",
    );
  }
  const apiVersion = source.match(/^(?:var|const) PUBLIC_API_VERSION = "([^"]+)";$/m)?.[1];
  const declaredVersion = declarations.match(
    /^declare const PUBLIC_API_VERSION = "([^"]+)";$/m,
  )?.[1];
  if (!apiVersion || apiVersion !== declaredVersion) {
    extractionError("PUBLIC_API_VERSION is missing or differs between runtime and declarations");
  }
  const routes = Object.fromEntries(
    Object.entries(extractContractRoutes(source)).map(([key, bindings]) => [
      key,
      routeSchema.parse(bindings),
    ]),
  );
  const exportBlocks = [...source.matchAll(/\bexport\s*\{([^{}]*)\}\s*;/g)];
  const typeExportBlocks = [...declarations.matchAll(/\bexport\s*\{([^{}]*)\}\s*;/g)];
  if (exportBlocks.length !== 1 || typeExportBlocks.length !== 1) {
    extractionError("exactly one named export block is supported in each SDK entry file");
  }
  const exportList = exportBlocks[0]?.[1];
  const declarationExports = typeExportBlocks[0]?.[1];
  if (
    !exportList ||
    !declarationExports ||
    /\bexport\s/.test(source.replace(exportBlocks[0]?.[0] ?? "", "")) ||
    /\bexport\s/.test(declarations.replace(typeExportBlocks[0]?.[0] ?? "", ""))
  ) {
    extractionError("unsupported export layout");
  }
  const runtimeDefinitions = collectDefinitions(
    source,
    RUNTIME_DEFINITION_START,
    RUNTIME_DEFINITION_BOUNDARY,
  );
  const declaredDefinitions = collectDefinitions(
    declarations,
    DECL_DEFINITION_START,
    DECL_DEFINITION_BOUNDARY,
  );
  const declarationAliasMap = new Map<string, string>();
  for (const item of declarationExports.split(",")) {
    const [declaredLocal, declaredExported] = parseExportAlias(item);
    if (declaredLocal && declaredExported && !declarationAliasMap.has(declaredExported)) {
      declarationAliasMap.set(declaredExported, declaredLocal);
    }
  }
  const schemas: Surface["schemas"] = {};
  const publicNames = new Map<string, string>();
  for (const entry of exportList.split(",")) {
    const [local, exported] = parseExportAlias(entry);
    if (!local || !exported.endsWith("Schema")) continue;
    if (publicNames.has(local)) extractionError(`ambiguous schema exports for ${local}`);
    publicNames.set(local, exported);
    const declarationName = declarationAliasMap.get(exported);
    if (!declarationName) extractionError(`missing exported schema ${exported} in declarations`);
    schemas[exported] = hash(
      fingerprintDefinition(declarationName, declaredDefinitions) +
        fingerprintDefinition(local, runtimeDefinitions),
    );
  }
  if (
    runtimeScan.exports.filter((name) => name.endsWith("Schema")).length !==
    Object.keys(schemas).length
  ) {
    extractionError("not every runtime schema export was recognized");
  }
  if (!Object.keys(schemas).length) extractionError("no exported schemas were recognized");
  for (const [route, bindings] of Object.entries(routes)) {
    for (const field of ["requestParams", "requestBody", "responseBody"] as const) {
      const schema = bindings[field];
      if (schema === null) continue;
      const exported = publicNames.get(schema);
      if (!exported || !Object.hasOwn(schemas, exported)) {
        extractionError(`${route} references missing exported schema ${schema}`);
      }
      bindings[field] = exported;
    }
  }
  return {
    sdkVersion: version,
    apiVersion,
    routes,
    schemas,
    runtimeHash: hash(source),
    declarationsHash: hash(declarations),
  };
}

export function compareSurfaces(before: Surface, after: Surface): string[] {
  const issues: string[] = [];
  if (before.apiVersion !== after.apiVersion) {
    issues.push(`PUBLIC_API_VERSION changed: ${before.apiVersion} -> ${after.apiVersion}`);
  }
  for (const [kind, previous, current] of [
    ["route", before.routes, after.routes],
    ["schema", before.schemas, after.schemas],
  ] as const) {
    for (const name of [...new Set([...Object.keys(previous), ...Object.keys(current)])].sort(
      compareCodeUnits,
    )) {
      if (!Object.hasOwn(previous, name)) issues.push(`new ${kind} ${name}`);
      else if (!Object.hasOwn(current, name)) issues.push(`removed ${kind} ${name}`);
      else if (JSON.stringify(previous[name]) !== JSON.stringify(current[name])) {
        issues.push(`changed ${kind} ${name}`);
      }
    }
  }
  if (before.runtimeHash !== after.runtimeHash) {
    issues.push("SDK runtime bundle changed; review runtime schema refinements and implementation");
  }
  if (before.declarationsHash !== after.declarationsHash) {
    issues.push("SDK declarations changed; review referenced schema types and interfaces");
  }
  return issues;
}

export async function readInstalledSurface(
  packageDirectory = dirname(fileURLToPath(import.meta.resolve("@capacities/api/package.json"))),
): Promise<Surface> {
  const entrypoints = z
    .object({
      name: z.literal("@capacities/api"),
      version: z.string(),
      module: z.literal("./dist/index.js"),
      types: z.literal("./dist/index.d.ts"),
      exports: z
        .object({
          ".": z
            .object({
              import: z
                .object({
                  types: z.literal("./dist/index.d.ts"),
                  default: z.literal("./dist/index.js"),
                })
                .strict(),
              require: z
                .object({
                  types: z.literal("./dist/index.d.cts"),
                  default: z.literal("./dist/index.cjs"),
                })
                .strict()
                .optional(),
            })
            .strict(),
        })
        .strict(),
    })
    .safeParse(await Bun.file(join(packageDirectory, "package.json")).json());
  if (!entrypoints.success) {
    extractionError(
      "unsupported SDK entrypoint layout; expected dist/index.js and dist/index.d.ts import exports, module and types",
    );
  }
  const [source, declarations] = await Promise.all([
    Bun.file(join(packageDirectory, "dist/index.js")).text(),
    Bun.file(join(packageDirectory, "dist/index.d.ts")).text(),
  ]);
  return extractSurface(source, declarations, entrypoints.data.version);
}

export async function readBaseline() {
  return baselineSchema.parse(await Bun.file(BASELINE_PATH).json());
}

export function checkAlignment(input: {
  surface: Surface;
  routes: Record<string, { method: string; path: string; responseSchema: z.ZodType | undefined }>;
  sdk: Record<string, unknown>;
  fixtures: Record<string, unknown>;
  bindings: Record<string, string | null>;
  expectedRoutes: string[];
}): string[] {
  const issues: string[] = [];
  const { surface, routes, sdk, fixtures, bindings, expectedRoutes } = input;
  if (sdk.PUBLIC_API_VERSION !== surface.apiVersion) {
    issues.push(`PUBLIC_API_VERSION runtime export does not match ${surface.apiVersion}`);
  }
  for (const name of expectedRoutes) {
    if (!Object.hasOwn(routes, name)) issues.push(`missing CLI route ${name} in src/api/routes.ts`);
  }
  for (const name of Object.keys(bindings)) {
    if (!Object.hasOwn(routes, name))
      issues.push(`fixture binding references missing CLI route ${name}`);
  }
  const registeredFixtures = new Set(
    Object.values(bindings).filter((fixture): fixture is string => fixture !== null),
  );
  for (const name of Object.keys(fixtures)) {
    if (!registeredFixtures.has(name))
      issues.push(`unregistered fixture ${name} in test/fixtures/api.ts`);
  }
  for (const [name, route] of Object.entries(routes)) {
    const key = `${route.method} ${route.path}`;
    const contract = surface.routes[key];
    if (!contract) issues.push(`${name}: ${key} is not in the SDK contract`);
    const schemaName = contract?.responseBody;
    if (contract && schemaName === null) {
      if (route.responseSchema !== undefined) {
        issues.push(
          `${name}: SDK ${key} declares no response body; a CLI response schema is unsupported`,
        );
      }
      if (!Object.hasOwn(bindings, name)) {
        issues.push(`missing fixture binding for ${name}`);
      } else if (bindings[name] !== null) {
        issues.push(`${name}: SDK ${key} declares no response body; fixture binding must be null`);
      }
      continue;
    }
    if (
      schemaName &&
      (!Object.hasOwn(sdk, schemaName) || sdk[schemaName] !== route.responseSchema)
    ) {
      issues.push(`${name}: responseSchema must reference SDK ${schemaName} for ${key}`);
    }
    const fixtureName = Object.hasOwn(bindings, name) ? bindings[name] : undefined;
    if (typeof fixtureName !== "string" || fixtureName.length === 0) {
      if (!Object.hasOwn(bindings, name) || route.responseSchema !== undefined || schemaName) {
        issues.push(`missing fixture binding for ${name}`);
      }
    } else if (!Object.hasOwn(fixtures, fixtureName)) {
      issues.push(`missing fixture ${fixtureName} for ${name}`);
    } else if (route.responseSchema) {
      const result = route.responseSchema.safeParse(fixtures[fixtureName]);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push(
            `${fixtureName} (${key}): ${issue.path.join(".") || "<root>"}: ${issue.message}`,
          );
        }
      }
    }
  }
  return issues;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--write-baseline")) {
    throw new Error("Usage: bun run scripts/check-api-drift.ts [--write-baseline]");
  }
  const [{ API_ROUTES }, fixtures, sdk] = await Promise.all([
    import("../src/api/routes"),
    import("../test/fixtures/api"),
    import("@capacities/api"),
  ]);
  const surface = await readInstalledSurface();
  const writingBaseline = args[0] === "--write-baseline";
  const baseline = writingBaseline ? null : await readBaseline();
  const issues = checkAlignment({
    surface,
    routes: API_ROUTES,
    sdk,
    fixtures,
    bindings: FIXTURE_BINDINGS,
    expectedRoutes: Object.keys(baseline?.cliRoutes ?? API_ROUTES),
  });
  if (baseline) {
    issues.push(...compareSurfaces(baseline, surface));
    for (const [name, route] of Object.entries(API_ROUTES)) {
      const previous = baseline.cliRoutes[name];
      if (
        !previous ||
        previous.method !== route.method ||
        previous.path !== route.path ||
        previous.fixture !== FIXTURE_BINDINGS[name]
      ) {
        issues.push(`CLI route or fixture binding changed: ${name}; review baseline coverage`);
      }
    }
  }
  if (issues.length) throw new Error(issues.join("\n"));
  if (writingBaseline) {
    await Bun.write(
      BASELINE_PATH,
      `${JSON.stringify(
        {
          ...surface,
          cliRoutes: Object.fromEntries(
            Object.entries(API_ROUTES).map(([name, route]) => [
              name,
              { method: route.method, path: route.path, fixture: FIXTURE_BINDINGS[name] ?? null },
            ]),
          ),
        },
        null,
        2,
      )}\n`,
    );
    console.log(
      "Wrote scripts/api-sdk-baseline.json. Review every endpoint and schema diff before committing.",
    );
  } else {
    console.log(
      `SDK ${surface.sdkVersion}, API ${surface.apiVersion}: ${Object.keys(surface.routes).length} SDK routes, ${Object.keys(API_ROUTES).length} CLI routes and all fixtures aligned.`,
    );
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(
      `API drift check failed:\n${error instanceof Error ? error.message : String(error)}`,
    );
    console.error("Review src/api/routes.ts, test/fixtures/api.ts and SDK dist/index.{js,d.ts}.");
    console.error(
      "After resolving drift, review a baseline refresh: bun run scripts/check-api-drift.ts --write-baseline",
    );
    process.exitCode = 1;
  }
}
