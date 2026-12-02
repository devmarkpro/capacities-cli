import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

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
        fixture: z.string(),
      })
      .strict(),
  ),
});

export type Surface = z.infer<typeof surfaceSchema>;
const BASELINE_PATH = fileURLToPath(new URL("./api-sdk-baseline.json", import.meta.url));

export const FIXTURE_BINDINGS: Record<string, string> = {
  spaceGet: "SPACE_FIXTURE",
  spaceStructures: "SPACE_STRUCTURES_FIXTURE",
};

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function extractionError(detail: string): never {
  throw new Error(
    `SDK extraction failed: ${detail}. Review the SDK bundle and update the adapter.`,
  );
}

function collectDefinitions(source: string, pattern: RegExp): Map<string, string> {
  const definitions = new Map<string, string>();
  for (const match of source.matchAll(pattern)) {
    if (match[1]) definitions.set(match[1], match[0].trim());
  }
  return definitions;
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
    JSON.stringify(
      [...included].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
    ),
  );
}

export function extractSurface(source: string, declarations: string, version: string): Surface {
  const apiVersion = source.match(/^(?:var|const) PUBLIC_API_VERSION = "([^"]+)";$/m)?.[1];
  const declaredVersion = declarations.match(
    /^declare const PUBLIC_API_VERSION = "([^"]+)";$/m,
  )?.[1];
  if (!apiVersion || apiVersion !== declaredVersion) {
    extractionError("PUBLIC_API_VERSION is missing or differs between runtime and declarations");
  }
  const contract = source.match(/^(?:var|const) publicApiContract = \{([\s\S]*?)^\};/m)?.[1];
  if (!contract) extractionError("publicApiContract is absent or empty");

  // This private SDK layout is not a public API. Reject incomplete extraction on layout changes.
  const paths = [...contract.matchAll(/^( {4})(\S[^\n]*):\s*\{$/gm)];
  const methods = [...contract.matchAll(/^( +)(\w+): defineContract\(\{$/gm)];
  const invocationCount = [...contract.matchAll(/\bdefineContract\s*\(/g)].length;
  if (!methods.length || methods.length !== invocationCount) {
    extractionError("not every endpoint definition was recognized");
  }
  const routes: Surface["routes"] = {};
  for (const [index, method] of methods.entries()) {
    const header = paths.findLast((candidate) => candidate.index < method.index);
    const path = header?.[2]?.match(/^"(\/[A-Za-z0-9/{}:_.-]*)"$/)?.[1];
    const verb = method[2]?.toUpperCase();
    if (
      !path ||
      method[1]?.length !== 6 ||
      !header ||
      /^ {4}\}/m.test(contract.slice(header.index + header[0].length, method.index)) ||
      !verb ||
      !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(verb)
    ) {
      extractionError("unrecognized endpoint method or path");
    }
    const key = `${verb} ${path}`;
    if (Object.hasOwn(routes, key)) extractionError(`duplicate route ${key}`);
    const section = contract.slice(method.index, methods[index + 1]?.index);
    const fields: Record<string, string | null> = {};
    for (const name of ["requestParams", "requestBody", "responseBody"] as const) {
      const value = section.match(new RegExp(`^${method[1]}  ${name}: ([^\\n]+),$`, "m"))?.[1];
      if (!value || (value !== "void 0" && !/^[\w$]+$/.test(value))) {
        extractionError(`missing or unsupported ${name} for ${key}`);
      }
      fields[name] = value === "void 0" ? null : value;
    }
    routes[key] = routeSchema.parse(fields);
  }
  if (
    new Set(paths.map((path) => path[2])).size !==
    new Set(Object.keys(routes).map((route) => route.slice(route.indexOf(" ") + 1))).size
  ) {
    extractionError("not every endpoint path was recognized");
  }

  const exportList =
    source.match(/^export \{([\s\S]*?)^\};/m)?.[1] ?? source.match(/^export \{ ([^\n]+) \};/m)?.[1];
  if (!exportList) extractionError("missing SDK exports");
  const runtimeDefinitions = collectDefinitions(
    source,
    /^(?:var|const|let|function|class) ([\w$]+)[\s\S]*?(?=^(?:var |const |let |function |class |import |export )|(?![\s\S]))/gm,
  );
  const declaredDefinitions = collectDefinitions(
    declarations,
    /^(?:declare (?:const|class|function|enum)|type|interface) ([\w$]+)[\s\S]*?(?=^(?:declare |type |interface |import |export )|(?![\s\S]))/gm,
  );
  const declarationExports = declarations.match(/^export \{([\s\S]*?)\};/m)?.[1];
  const schemas: Surface["schemas"] = {};
  for (const entry of exportList.split(",")) {
    const [local, exported = local] = entry.trim().split(/\s+as\s+/);
    if (!local || !exported?.endsWith("Schema")) continue;
    const declarationEntry = declarationExports
      ?.split(",")
      .map((item) => item.trim())
      .find((item) => item === exported || item.endsWith(` as ${exported}`));
    if (!declarationEntry) extractionError(`missing exported schema ${exported} in declarations`);
    const declarationName = declarationEntry.split(/\s+as\s+/)[0];
    if (!declarationName) extractionError(`missing declaration for ${exported}`);
    schemas[exported] = hash(
      fingerprintDefinition(declarationName, declaredDefinitions) +
        fingerprintDefinition(local, runtimeDefinitions),
    );
  }
  if (!Object.keys(schemas).length) extractionError("no exported schemas were recognized");
  for (const [route, bindings] of Object.entries(routes)) {
    for (const schema of Object.values(bindings)) {
      if (schema !== null && !Object.hasOwn(schemas, schema)) {
        extractionError(`${route} references missing exported schema ${schema}`);
      }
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
    for (const name of [...new Set([...Object.keys(previous), ...Object.keys(current)])].sort()) {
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
  packageDirectory = dirname(dirname(fileURLToPath(import.meta.resolve("@capacities/api")))),
): Promise<Surface> {
  const [source, declarations, metadata] = await Promise.all([
    Bun.file(join(packageDirectory, "dist/index.js")).text(),
    Bun.file(join(packageDirectory, "dist/index.d.ts")).text(),
    Bun.file(join(packageDirectory, "package.json")).json(),
  ]);
  const { version } = z
    .object({ name: z.literal("@capacities/api"), version: z.string() })
    .parse(metadata);
  return extractSurface(source, declarations, version);
}

export async function readBaseline() {
  return baselineSchema.parse(await Bun.file(BASELINE_PATH).json());
}

export function checkAlignment(input: {
  surface: Surface;
  routes: Record<string, { method: string; path: string; responseSchema: z.ZodType }>;
  sdk: Record<string, unknown>;
  fixtures: Record<string, unknown>;
  bindings: Record<string, string>;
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
  const registeredFixtures = Object.values(bindings);
  for (const name of Object.keys(fixtures)) {
    if (!registeredFixtures.includes(name))
      issues.push(`unregistered fixture ${name} in test/fixtures/api.ts`);
  }
  for (const [name, route] of Object.entries(routes)) {
    const key = `${route.method} ${route.path}`;
    const contract = surface.routes[key];
    if (!contract) issues.push(`${name}: ${key} is not in the SDK contract`);
    const schemaName = contract?.responseBody;
    if (schemaName && sdk[schemaName] !== route.responseSchema) {
      issues.push(`${name}: responseSchema must reference SDK ${schemaName} for ${key}`);
    }
    const fixtureName = bindings[name];
    if (!fixtureName) {
      issues.push(`missing fixture binding for ${name}`);
    } else if (!Object.hasOwn(fixtures, fixtureName)) {
      issues.push(`missing fixture ${fixtureName} for ${name}`);
    } else {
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
              { method: route.method, path: route.path, fixture: FIXTURE_BINDINGS[name] },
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
