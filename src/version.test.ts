import { expect, test } from "bun:test";
import packageJson from "../package.json";
import { CLI_VERSION } from "./version";

test("source execution uses the development package version", () => {
  expect(CLI_VERSION).toBe(packageJson.version);
});

test("bundles embed a release version without changing the source package", async () => {
  const result = await Bun.build({
    entrypoints: [`${import.meta.dir}/version.ts`],
    target: "bun",
    define: { __CAPACITIES_CLI_VERSION__: JSON.stringify("0.1.0-rc.1+build.7") },
  });
  expect(result.success).toBe(true);
  const source = await result.outputs[0]?.text();
  expect(source).toBeString();
  const bundled = await import(
    `data:text/javascript;base64,${Buffer.from(source ?? "").toString("base64")}`
  );
  expect(bundled.CLI_VERSION).toBe("0.1.0-rc.1+build.7");
  expect(bundled.SDK_VERSION).toBe(packageJson.dependencies["@capacities/api"]);
});
