import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageJson from "../package.json";

const zodVersion = packageJson.dependencies.zod;

async function packageArchive(name: string, version: string, source: string) {
  const archive = new Bun.Archive({
    "package/package.json": JSON.stringify({ name, version }),
    "package/index.js": source,
  });
  const bytes = Bun.gzipSync(await archive.bytes());
  return { bytes, integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}` };
}

test("candidate installation fetches a republished SDK despite a stale shared cache", async () => {
  const directory = await mkdtemp(join(tmpdir(), "api-install-test-"));
  const sharedCache = join(directory, "shared-cache");
  const v1 = await packageArchive("@capacities/api", "1.2.0", "// old SDK\n");
  const v2 = await packageArchive("@capacities/api", "1.2.0", "// republished SDK\n");
  const zod = await packageArchive("zod", zodVersion, "// synthetic install-only zod package\n");
  const requests: string[] = [];
  let revision = 1;
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);
      requests.push(path);
      const metadata = (name: string, version: string, tarball: string, integrity: string) =>
        Response.json({
          name,
          "dist-tags": { latest: version },
          versions: {
            [version]: {
              name,
              version,
              dist: { tarball: new URL(tarball, request.url).href, integrity },
            },
          },
        });
      if (path === "/@capacities/api") {
        return metadata(
          "@capacities/api",
          "1.2.0",
          `/api-${revision}.tgz`,
          revision === 1 ? v1.integrity : v2.integrity,
        );
      }
      if (path === "/zod") return metadata("zod", zodVersion, "/zod.tgz", zod.integrity);
      if (path === "/api-1.tgz") return new Response(v1.bytes);
      if (path === "/api-2.tgz") return new Response(v2.bytes);
      if (path === "/zod.tgz") return new Response(zod.bytes);
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const seed = join(directory, "seed");
    await mkdir(seed);
    await Bun.write(
      join(seed, "package.json"),
      JSON.stringify({
        private: true,
        dependencies: { "@capacities/api": "1.2.0", zod: zodVersion },
      }),
    );
    const child = Bun.spawn(
      [
        process.execPath,
        "install",
        "--ignore-scripts",
        "--cache-dir",
        sharedCache,
        "--registry",
        server.url.href,
      ],
      {
        cwd: seed,
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, BUN_INSTALL_CACHE_DIR: sharedCache },
      },
    );
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect({ code, output: code === 0 ? "" : stdout + stderr }).toEqual({ code: 0, output: "" });
    expect(await Bun.file(join(seed, "node_modules/@capacities/api/index.js")).text()).toBe(
      "// old SDK\n",
    );

    revision = 2;
    requests.length = 0;
    const candidate = join(directory, "candidate");
    await mkdir(candidate);
    const invocation = `import { installCandidate } from ${JSON.stringify(new URL("./check-api-upstream.ts", import.meta.url).href)};
await installCandidate("1.2.0", ${JSON.stringify(candidate)}, ${JSON.stringify(server.url.href)});`;
    const install = Bun.spawn([process.execPath, "-e", invocation], {
      cwd: candidate,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, BUN_INSTALL_CACHE_DIR: sharedCache },
    });
    const [installCode, installOutput, installError] = await Promise.all([
      install.exited,
      new Response(install.stdout).text(),
      new Response(install.stderr).text(),
    ]);
    expect({
      code: installCode,
      output: installCode === 0 ? "" : installOutput + installError,
    }).toEqual({ code: 0, output: "" });
    expect(await Bun.file(join(candidate, "node_modules/@capacities/api/index.js")).text()).toBe(
      "// republished SDK\n",
    );
    expect(requests).toContain("/api-2.tgz");
  } finally {
    server.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
});
