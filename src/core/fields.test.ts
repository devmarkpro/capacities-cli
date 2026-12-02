import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { CliError } from "./errors";
import { assertFieldPathsExist, parseFieldPaths, selectFields } from "./fields";

const spaceSchema = z.toJSONSchema(
  z.object({
    id: z.string(),
    title: z.string(),
    icon: z.object({ type: z.string(), val: z.string() }).optional(),
  }),
);

const structuresSchema = z.toJSONSchema(
  z.object({
    structures: z.array(
      z.object({
        id: z.union([z.uuid(), z.enum(["RootPage"])]),
        title: z.string(),
        collections: z.array(z.object({ id: z.string(), title: z.string() })),
      }),
    ),
  }),
);

const paginatedObjectsSchema = z.toJSONSchema(
  z.object({
    items: z.array(
      z.object({
        id: z.uuid(),
        structureId: z.union([z.uuid(), z.enum(["RootPage"])]),
        title: z.string(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  }),
);

describe("parseFieldPaths", () => {
  test("splits, trims and drops empty entries", () => {
    expect(parseFieldPaths(" id, title ,,")).toEqual(["id", "title"]);
  });
});

describe("selectFields", () => {
  test("keeps only the selected top-level fields", () => {
    const data = { id: "1", title: "Notes", icon: { type: "emoji", val: "x" } };

    expect(selectFields(data, ["id", "title"])).toEqual({ id: "1", title: "Notes" });
  });

  test("applies the rest of the path to each array element", () => {
    const data = {
      structures: [
        { id: "a", title: "Book", collections: [] },
        { id: "b", title: "Note", collections: [] },
      ],
    };

    expect(selectFields(data, ["structures.id", "structures.title"])).toEqual({
      structures: [
        { id: "a", title: "Book" },
        { id: "b", title: "Note" },
      ],
    });
  });

  test.each([[["icon", "icon.type"]], [["icon.type", "icon"]]])(
    "a parent path keeps the whole subtree regardless of order (%p)",
    (paths) => {
      const data = { icon: { type: "emoji", val: "x" }, id: "1", type: "root-level" };

      expect(selectFields(data, paths)).toEqual({ icon: { type: "emoji", val: "x" } });
    },
  );

  test("selects nested fields", () => {
    expect(selectFields({ icon: { type: "emoji", val: "x" } }, ["icon.val"])).toEqual({
      icon: { val: "x" },
    });
  });

  test("skips optional fields that are absent", () => {
    expect(selectFields({ id: "1" }, ["id", "icon"])).toEqual({ id: "1" });
  });

  test("applies paths directly to each item of a paginated { items, nextCursor } result", () => {
    const page = {
      items: [
        { id: "1", structureId: "RootPage", title: "Alpha" },
        { id: "2", structureId: "RootPage", title: "Beta" },
      ],
      nextCursor: "00000000-0000-4000-8000-000000000001",
    };

    expect(selectFields(page, ["id", "title"])).toEqual({
      items: [
        { id: "1", title: "Alpha" },
        { id: "2", title: "Beta" },
      ],
      nextCursor: "00000000-0000-4000-8000-000000000001",
    });

    expect(selectFields({ items: [], nextCursor: null }, ["id"])).toEqual({
      items: [],
      nextCursor: null,
    });
  });
});

describe("assertFieldPathsExist", () => {
  test("accepts paths in the schema, including through arrays and unions", () => {
    expect(() =>
      assertFieldPathsExist(
        ["structures.id", "structures.collections.title"],
        structuresSchema as never,
      ),
    ).not.toThrow();
  });

  test("rejects an unknown field and lists the available ones", () => {
    try {
      assertFieldPathsExist(["nope"], spaceSchema as never);
      throw new Error("expected a CliError");
    } catch (error) {
      expect(error).toBeInstanceOf(CliError);
      const cliError = error as CliError;
      expect(cliError.code).toBe("usage_error");
      expect(cliError.details).toMatchObject({
        unknown: ["nope"],
        available: ["icon", "icon.type", "icon.val", "id", "title"],
      });
    }
  });

  test("accepts any path below an open schema", () => {
    expect(() => assertFieldPathsExist(["a.b"], { type: "object" })).toThrow(CliError);
    expect(() =>
      assertFieldPathsExist(["a.b"], { type: "object", additionalProperties: {} }),
    ).not.toThrow();
  });

  test("blocks prototype pollution paths even against an open schema", () => {
    const openSchema = { type: "object", additionalProperties: {} };
    expect(() => assertFieldPathsExist(["__proto__.polluted"], openSchema)).toThrow(CliError);
    expect(() => assertFieldPathsExist(["constructor.prototype.polluted"], openSchema)).toThrow(
      CliError,
    );

    const projected = selectFields({ a: 1 }, [
      "__proto__.polluted",
      "constructor.prototype.x",
      "a",
    ]);
    expect(projected).toEqual({ a: 1 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  test("validates paginated { items, nextCursor } fields against item schema and rejects unknown fields", () => {
    expect(() =>
      assertFieldPathsExist(["id", "title"], paginatedObjectsSchema as never),
    ).not.toThrow();

    try {
      assertFieldPathsExist(["nope"], paginatedObjectsSchema as never);
      throw new Error("expected a CliError");
    } catch (error) {
      expect(error).toBeInstanceOf(CliError);
      const cliError = error as CliError;
      expect(cliError.code).toBe("usage_error");
      expect(cliError.details).toMatchObject({
        unknown: ["nope"],
        available: ["id", "structureId", "title"],
      });
    }

    expect(() =>
      assertFieldPathsExist(["__proto__.polluted"], paginatedObjectsSchema as never),
    ).toThrow(CliError);
  });
});
