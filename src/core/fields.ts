import { CliError } from "./errors";

export type JsonSchema = { readonly [key: string]: unknown };

type FieldTree = Map<string, FieldTree | true>;

const MAX_LISTED_DEPTH = 2;
const FORBIDDEN_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

export function parseFieldPaths(value: string): string[] {
  return value
    .split(",")
    .map((path) => path.trim())
    .filter((path) => path !== "");
}

/**
 * Throws a usage error for a path the output schema cannot contain, listing the paths it can.
 * Checking against the schema rather than the data makes the error the same for every response.
 */
export function assertFieldPathsExist(paths: readonly string[], schema: JsonSchema): void {
  const unknown = paths.filter((path) => {
    const segments = path.split(".");
    if (segments.some((segment) => segment === "" || FORBIDDEN_SEGMENTS.has(segment))) {
      return true;
    }
    return !schemaHasPath(schema, schema, segments);
  });
  if (unknown.length === 0) {
    return;
  }
  const available = listFieldPaths(schema);
  throw new CliError("usage_error", `Unknown field: ${unknown.join(", ")}.`, {
    hint:
      available.length > 0
        ? `Available fields: ${available.join(", ")}.`
        : "Check `capacities schema <command>` for the output fields.",
    details: { option: "--fields", unknown, available },
  });
}

/**
 * Keeps only the selected paths. A path segment that reaches an array applies the rest of the
 * path to each element, so `structures.id` selects the id of every structure.
 * Note: when paginated `{ items, nextCursor }` list commands are added, extend `selectFields`
 * and `assertFieldPathsExist` to apply field paths directly to each element of `items` per the
 * `cli-output` spec.
 */
export function selectFields(data: unknown, paths: readonly string[]): unknown {
  return project(data, buildTree(paths));
}

function buildTree(paths: readonly string[]): FieldTree {
  const root: FieldTree = new Map();
  for (const path of paths) {
    const segments = path.split(".");
    if (segments.some((segment) => segment === "" || FORBIDDEN_SEGMENTS.has(segment))) {
      continue;
    }
    addPath(root, segments);
  }
  return root;
}

function addPath(root: FieldTree, segments: readonly string[]): void {
  let node = root;
  for (const [index, segment] of segments.entries()) {
    if (index === segments.length - 1) {
      node.set(segment, true);
      return;
    }
    const existing = node.get(segment);
    if (existing === true) {
      // A parent path is already selected in full, so this narrower path adds nothing.
      return;
    }
    const child: FieldTree = existing ?? new Map();
    node.set(segment, child);
    node = child;
  }
}

function project(value: unknown, tree: FieldTree): unknown {
  if (Array.isArray(value)) {
    return value.map((element) => project(element, tree));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const result = Object.create(null) as Record<string, unknown>;
  for (const [key, subtree] of tree.entries()) {
    if (Object.hasOwn(value, key)) {
      result[key] = subtree === true ? value[key] : project(value[key], subtree);
    }
  }
  return { ...result };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function schemaHasPath(schema: JsonSchema, root: JsonSchema, segments: readonly string[]): boolean {
  const [head, ...rest] = segments;
  if (head === undefined) {
    return true;
  }
  const resolved = resolveRef(schema, root);
  if (isOpen(resolved)) {
    return true;
  }
  return childSchemas(resolved, root, head).some((child) => schemaHasPath(child, root, rest));
}

function childSchemas(schema: JsonSchema, root: JsonSchema, segment: string): JsonSchema[] {
  const resolved = resolveRef(schema, root);
  const branches = combinedBranches(resolved);
  if (branches.length > 0) {
    return branches.flatMap((branch) => childSchemas(branch, root, segment));
  }
  if (isSchema(resolved.items)) {
    return childSchemas(resolved.items, root, segment);
  }
  const properties = resolved.properties;
  if (isSchema(properties) && Object.hasOwn(properties, segment) && isSchema(properties[segment])) {
    return [properties[segment]];
  }
  if (resolved.additionalProperties === true || isSchema(resolved.additionalProperties)) {
    return [{}];
  }
  return [];
}

function listFieldPaths(schema: JsonSchema): string[] {
  const paths = new Set<string>();
  const visit = (node: JsonSchema, prefix: string, depth: number) => {
    const resolved = resolveRef(node, schema);
    const branches = combinedBranches(resolved);
    if (branches.length > 0) {
      for (const branch of branches) visit(branch, prefix, depth);
      return;
    }
    if (isSchema(resolved.items)) {
      visit(resolved.items, prefix, depth);
      return;
    }
    if (!isSchema(resolved.properties) || depth >= MAX_LISTED_DEPTH) {
      return;
    }
    for (const [key, child] of Object.entries(resolved.properties)) {
      const path = prefix === "" ? key : `${prefix}.${key}`;
      paths.add(path);
      if (isSchema(child)) visit(child, path, depth + 1);
    }
  };
  visit(schema, "", 0);
  return [...paths].sort();
}

function combinedBranches(schema: JsonSchema): JsonSchema[] {
  return ["anyOf", "oneOf", "allOf"].flatMap((key) => {
    const value = schema[key];
    return Array.isArray(value) ? value.filter(isSchema) : [];
  });
}

function resolveRef(schema: JsonSchema, root: JsonSchema): JsonSchema {
  const ref = schema.$ref;
  if (typeof ref !== "string" || !ref.startsWith("#/")) {
    return schema;
  }
  let target: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    target = isSchema(target) && Object.hasOwn(target, part) ? target[part] : undefined;
  }
  return isSchema(target) ? target : {};
}

/** A schema without structural keywords accepts any value, so any path below it is valid. */
function isOpen(schema: JsonSchema): boolean {
  const structural = ["type", "properties", "items", "anyOf", "oneOf", "allOf", "$ref", "enum"];
  return !structural.some((key) => key in schema) && schema.const === undefined;
}

function isSchema(value: unknown): value is JsonSchema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
