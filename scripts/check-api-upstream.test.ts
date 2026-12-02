import { describe, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { readBaseline } from "./check-api-drift";
import { resolveLatestVersion, runUpstreamCheck } from "./check-api-upstream";

describe("upstream registry metadata", () => {
  test("reads latest from a local registry without contacting Capacities", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(request) {
        expect(new URL(request.url).pathname).toBe("/@capacities%2fapi/latest");
        return Response.json({ name: "@capacities/api", version: "1.2.1" });
      },
    });
    try {
      expect(await resolveLatestVersion(server.url.href)).toBe("1.2.1");
    } finally {
      server.stop(true);
    }
  });

  test.each([
    ["registry error", 503, {}, "HTTP 503"],
    [
      "invalid version",
      200,
      { name: "@capacities/api", version: "latest; echo unsafe" },
      "registry metadata",
    ],
    ["wrong package", 200, { name: "other-package", version: "1.2.1" }, "registry metadata"],
    ["invalid JSON", 200, null, "Invalid registry JSON"],
  ])("fails clearly for %s", async (_name, status, body, message) => {
    const server = Bun.serve({
      port: 0,
      fetch: () => (body === null ? new Response("{broken") : Response.json(body, { status })),
    });
    try {
      await expect(resolveLatestVersion(server.url.href)).rejects.toThrow(message);
    } finally {
      server.stop(true);
    }
  });
});

describe("isolated upstream inspection", () => {
  const sourceDirectory = new URL("../node_modules/@capacities/api/", import.meta.url);
  async function syntheticInstaller(version: string, directory: string, mutation = "") {
    const destination = join(directory, "node_modules/@capacities/api");
    await mkdir(join(destination, "dist"), { recursive: true });
    await Bun.write(
      join(destination, "package.json"),
      JSON.stringify({
        ...(await Bun.file(new URL("package.json", sourceDirectory)).json()),
        version,
      }),
    );
    await Bun.write(
      join(destination, "dist/index.js"),
      `${await Bun.file(new URL("dist/index.js", sourceDirectory)).text()}${mutation}`,
    );
    await Bun.write(
      join(destination, "dist/index.d.ts"),
      await Bun.file(new URL("dist/index.d.ts", sourceDirectory)).text(),
    );
  }

  test("reports a newer unchanged SDK and cleans up its temporary installation", async () => {
    let directory = "";
    const result = await runUpstreamCheck({
      baseline: await readBaseline(),
      resolveVersion: async () => "1.2.1",
      install: async (version, root) => {
        directory = root;
        await syntheticInstaller(version, root);
      },
    });
    expect(result.drift).toBe(false);
    expect(result.report).toContain("1.2.0 -> 1.2.1");
    expect(result.report).toContain("No endpoint, schema or runtime changes");
    expect(
      await Bun.file(join(directory, "node_modules/@capacities/api/package.json")).exists(),
    ).toBe(false);
  });

  test("detects same-version runtime changes without executing candidate code", async () => {
    const result = await runUpstreamCheck({
      baseline: await readBaseline(),
      resolveVersion: async () => "1.2.0",
      install: (version, directory) =>
        syntheticInstaller(version, directory, '\nthrow new Error("must not execute");\n'),
    });
    expect(result.drift).toBe(true);
    expect(result.report).toContain("runtime bundle changed");
  });

  test("rejects installation and package identity failures rather than reporting no drift", async () => {
    await expect(
      runUpstreamCheck({
        baseline: await readBaseline(),
        resolveVersion: async () => "1.2.1",
        install: async () => {
          throw new Error("synthetic install failure");
        },
      }),
    ).rejects.toThrow("synthetic install failure");
    await expect(
      runUpstreamCheck({
        baseline: await readBaseline(),
        resolveVersion: async () => "1.2.1",
        install: (_version, directory) => syntheticInstaller("1.2.0", directory),
      }),
    ).rejects.toThrow("expected SDK 1.2.1");
  });
});
