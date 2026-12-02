import { describe, expect, test } from "bun:test";
import * as sdk from "@capacities/api";
import { z } from "zod";
import { API_ROUTES } from "../src/api/routes";
import * as fixtures from "../test/fixtures/api";
import {
  checkAlignment,
  compareSurfaces,
  extractSurface,
  FIXTURE_BINDINGS,
  readInstalledSurface,
} from "./check-api-drift";

const bundle = `
var getSpaceResponseSchema = z.object({ id: z.string() });
var PUBLIC_API_VERSION = "1.0.0";
var publicApiContract = {
  space: {
    "/space": {
      get: defineContract({
        requestParams: void 0,
        requestBody: void 0,
        responseBody: getSpaceResponseSchema,
      })
    }
  }
};
export { PUBLIC_API_VERSION, getSpaceResponseSchema };
`;
const declarations = `
declare const getSpaceResponseSchema: z.ZodObject<{ id: z.ZodString; }>;
declare const PUBLIC_API_VERSION = "1.0.0";
export { PUBLIC_API_VERSION, getSpaceResponseSchema };
`;

describe("SDK surface extraction", () => {
  test("extracts route bindings and API version without executing SDK code", () => {
    const surface = extractSurface(bundle, declarations, "1.2.0");
    expect(surface.apiVersion).toBe("1.0.0");
    expect(surface.routes).toEqual({
      "GET /space": {
        requestParams: null,
        requestBody: null,
        responseBody: "getSpaceResponseSchema",
      },
    });
    expect(Object.keys(surface.schemas)).toEqual(["getSpaceResponseSchema"]);
  });

  test.each([
    ["absent contract", bundle.replace("publicApiContract", "otherContract")],
    ["empty contract", bundle.replace(/ {6}get: defineContract\(\{[\s\S]*? {6}\}\)/, "")],
    ["unknown method", bundle.replace("get: defineContract", "fetch: defineContract")],
    ["unrecognized invocation", bundle.replace("get: defineContract({", "get: makeContract({")],
    ["missing schema field", bundle.replace("        responseBody: getSpaceResponseSchema,\n", "")],
    [
      "unsupported schema expression",
      bundle.replace("responseBody: getSpaceResponseSchema", "responseBody: makeSchema()"),
    ],
  ])("rejects %s rather than claiming no drift", (_name, source) => {
    expect(() => extractSurface(source, declarations, "1.2.0")).toThrow("SDK extraction failed");
  });

  test("recognizes complete inline contract definitions despite harmless spacing changes", () => {
    const spaced = bundle.replace("get: defineContract({", "get: defineContract ( {");
    expect(extractSurface(spaced, declarations, "1.2.0").routes).toEqual(
      extractSurface(bundle, declarations, "1.2.0").routes,
    );
  });

  test("rejects mismatched declaration and runtime API versions", () => {
    expect(() =>
      extractSurface(bundle, declarations.replace('"1.0.0"', '"2.0.0"'), "1.2.0"),
    ).toThrow("PUBLIC_API_VERSION");
  });

  test("rejects missing exported schema declarations", () => {
    expect(() =>
      extractSurface(
        bundle,
        declarations.replace(
          "declare const getSpaceResponseSchema: z.ZodObject<{ id: z.ZodString; }>;\n",
          "",
        ),
        "1.2.0",
      ),
    ).toThrow("getSpaceResponseSchema");
  });

  test("compares matching content independently of SDK package version", () => {
    const before = extractSurface(bundle, declarations, "1.2.0");
    expect(compareSurfaces(before, { ...before, sdkVersion: "1.2.1" })).toEqual([]);
  });

  test("fingerprints changed declarations and names new endpoints from real extracted input", () => {
    const before = extractSurface(bundle, declarations, "1.2.0");
    const after = extractSurface(
      bundle.replace('"/space": {', '"/space/new": {'),
      declarations.replace("id: z.ZodString", "id: z.ZodNumber"),
      "1.3.0",
    );
    const messages = compareSurfaces(before, after).join("\n");
    expect(messages).toContain("removed route GET /space");
    expect(messages).toContain("new route GET /space/new");
    expect(messages).toContain("changed schema getSpaceResponseSchema");
  });

  test("detects changes in a referenced declaration alias with unchanged schema declaration", () => {
    const aliased = declarations.replace(
      "declare const getSpaceResponseSchema: z.ZodObject<{ id: z.ZodString; }>;",
      "type Space = { id: string };\ndeclare const getSpaceResponseSchema: z.ZodType<Space>;",
    );
    const before = extractSurface(bundle, aliased, "1.2.0");
    const after = extractSurface(bundle, aliased.replace("id: string", "id: number"), "1.2.1");
    expect(compareSurfaces(before, after).join("\n")).toContain(
      "changed schema getSpaceResponseSchema",
    );
  });

  test("rejects an unsupported second path instead of reusing the previous path", () => {
    const source = bundle
      .replace(
        '    "/space": {',
        `    "/space": {
      get: defineContract({
        requestParams: void 0,
        requestBody: void 0,
        responseBody: getSpaceResponseSchema,
      })
    },
    "/other%20path": {`,
      )
      .replace('"/other%20path": {\n      get:', '"/other%20path": {\n      post:');
    expect(() => extractSurface(source, declarations, "1.2.0")).toThrow("SDK extraction failed");
  });

  test("names runtime-only refinements with unchanged declarations", () => {
    const before = extractSurface(bundle, declarations, "1.2.0");
    const after = extractSurface(
      bundle.replace("z.string()", "z.string().min(1)"),
      declarations,
      "1.2.1",
    );
    expect(compareSurfaces(before, after).join("\n")).toContain(
      "changed schema getSpaceResponseSchema",
    );
  });

  test("names runtime changes in referenced internal schema definitions", () => {
    const source = bundle.replace(
      "var getSpaceResponseSchema = z.object({ id: z.string() });",
      "var internalSchema = z.string();\nvar getSpaceResponseSchema = z.object({ id: internalSchema });",
    );
    const before = extractSurface(source, declarations, "1.2.0");
    const after = extractSurface(
      source.replace("z.string()", "z.string().min(1)"),
      declarations,
      "1.2.1",
    );
    expect(compareSurfaces(before, after).join("\n")).toContain(
      "changed schema getSpaceResponseSchema",
    );
  });

  test("fingerprints every merged declaration sharing an identifier", () => {
    const shared = "type Foo = { id: string };\ndeclare const Foo: z.ZodType<Foo>;\n";
    const types =
      shared + declarations.replace("z.ZodObject<{ id: z.ZodString; }>", "z.ZodType<Foo>");
    const before = extractSurface(bundle, types, "1.2.0");
    const after = extractSurface(bundle, types.replace("id: string", "id: number"), "1.2.1");
    expect(compareSurfaces(before, after).join("\n")).toContain(
      "changed schema getSpaceResponseSchema",
    );
  });

  test("reports added, removed and changed routes and schemas", () => {
    const before = extractSurface(bundle, declarations, "1.2.0");
    const after = {
      ...before,
      apiVersion: "2.0.0",
      routes: {
        "POST /space": {
          requestParams: null,
          requestBody: null,
          responseBody: "getSpaceResponseSchema",
        },
      },
      schemas: { newSchema: "different" },
      runtimeHash: "different",
    };
    const messages = compareSurfaces(before, after).join("\n");
    for (const expected of [
      "PUBLIC_API_VERSION",
      "removed route GET /space",
      "new route POST /space",
      "removed schema getSpaceResponseSchema",
      "new schema newSchema",
      "runtime bundle",
    ])
      expect(messages).toContain(expected);
    expect(
      compareSurfaces(before, {
        ...before,
        routes: {
          "GET /space": { requestParams: null, requestBody: null, responseBody: "otherSchema" },
        },
        schemas: { getSpaceResponseSchema: "different" },
      }).join("\n"),
    ).toContain("changed route GET /space");
    expect(
      compareSurfaces(before, {
        ...before,
        schemas: { getSpaceResponseSchema: "different" },
      }).join("\n"),
    ).toContain("changed schema getSpaceResponseSchema");
  });
});

describe("repository SDK alignment", () => {
  async function inputs() {
    return {
      surface: await readInstalledSurface(),
      routes: API_ROUTES,
      sdk,
      fixtures,
      bindings: FIXTURE_BINDINGS,
      expectedRoutes: Object.keys(API_ROUTES),
    };
  }

  test("accepts current SDK routes and fixtures", async () => {
    expect(checkAlignment(await inputs())).toEqual([]);
  });

  test("detects a deleted CLI route and an invalid route path or method", async () => {
    const input = await inputs();
    expect(
      checkAlignment({ ...input, routes: { spaceGet: API_ROUTES.spaceGet } }).join("\n"),
    ).toContain("missing CLI route spaceStructures");
    for (const route of [
      { ...API_ROUTES.spaceGet, path: "/missing" },
      { ...API_ROUTES.spaceGet, method: "POST" },
    ]) {
      expect(
        checkAlignment({ ...input, routes: { ...API_ROUTES, spaceGet: route } }).join("\n"),
      ).toContain("not in the SDK contract");
    }
  });

  test("rejects an incorrect SDK response-schema binding, even for valid fixtures", async () => {
    const input = await inputs();
    const messages = checkAlignment({
      ...input,
      routes: { ...API_ROUTES, spaceGet: { ...API_ROUTES.spaceGet, responseSchema: z.unknown() } },
    }).join("\n");
    expect(messages).toContain("spaceGet");
    expect(messages).toContain("getSpaceResponseSchema");
  });

  test("reports missing fixtures and validation paths", async () => {
    const input = await inputs();
    expect(checkAlignment({ ...input, fixtures: {} }).join("\n")).toContain(
      "missing fixture SPACE_FIXTURE",
    );
    const invalid = checkAlignment({
      ...input,
      fixtures: { ...fixtures, SPACE_FIXTURE: { title: 42 } },
    }).join("\n");
    expect(invalid).toContain("SPACE_FIXTURE");
    expect(invalid).toContain("id");
    expect(invalid).toContain("title");
  });

  test("rejects unregistered fixtures and uncovered routes", async () => {
    const input = await inputs();
    expect(
      checkAlignment({
        ...input,
        fixtures: { ...fixtures, UNREGISTERED_FIXTURE: {} },
      }).join("\n"),
    ).toContain("unregistered fixture UNREGISTERED_FIXTURE");
    expect(
      checkAlignment({
        ...input,
        bindings: { spaceGet: "SPACE_FIXTURE" },
      }).join("\n"),
    ).toContain("missing fixture binding for spaceStructures");
  });

  test("rejects a runtime API-version mismatch", async () => {
    const input = await inputs();
    expect(
      checkAlignment({
        ...input,
        sdk: { ...sdk, PUBLIC_API_VERSION: "2.0.0" },
      }).join("\n"),
    ).toContain("PUBLIC_API_VERSION");
  });

  test("rejects a CLI response schema on an SDK route with no response body", async () => {
    const input = await inputs();
    const issues = checkAlignment({
      ...input,
      routes: {
        objectDelete: {
          method: "DELETE",
          path: "/object",
          responseSchema: sdk.getSpaceResponseSchema,
        },
      },
      expectedRoutes: ["objectDelete"],
      bindings: { objectDelete: "SPACE_FIXTURE" },
      fixtures: { SPACE_FIXTURE: fixtures.SPACE_FIXTURE },
    });
    expect(issues.join("\n")).toContain("no response body");
  });

  test("requires an explicit null fixture binding on a void SDK route", async () => {
    const input = await inputs();
    const voidRoute = {
      objectDelete: {
        method: "DELETE",
        path: "/object",
        responseSchema: undefined,
      },
    };
    const missingBinding = checkAlignment({
      ...input,
      routes: voidRoute,
      expectedRoutes: ["objectDelete"],
      bindings: {},
      fixtures: {},
    });
    expect(missingBinding.join("\n")).toContain("missing fixture binding for objectDelete");

    const nonNullBinding = checkAlignment({
      ...input,
      routes: voidRoute,
      expectedRoutes: ["objectDelete"],
      bindings: { objectDelete: "SPACE_FIXTURE" },
      fixtures: { SPACE_FIXTURE: fixtures.SPACE_FIXTURE },
    });
    expect(nonNullBinding.join("\n")).toContain("fixture binding must be null");
  });

  test("rejects missing responseSchema or null fixture binding on a non-void SDK route", async () => {
    const input = await inputs();
    const missingSchema = checkAlignment({
      ...input,
      routes: {
        spaceGet: {
          method: "GET",
          path: "/space",
          responseSchema: undefined,
        },
      },
      expectedRoutes: ["spaceGet"],
      bindings: { spaceGet: "SPACE_FIXTURE" },
      fixtures: { SPACE_FIXTURE: fixtures.SPACE_FIXTURE },
    });
    expect(missingSchema.join("\n")).toContain("getSpaceResponseSchema");

    const nullBinding = checkAlignment({
      ...input,
      routes: { spaceGet: API_ROUTES.spaceGet },
      expectedRoutes: ["spaceGet"],
      bindings: { spaceGet: null },
      fixtures: {},
    });
    expect(nullBinding.join("\n")).toContain("missing fixture binding for spaceGet");
  });
});
