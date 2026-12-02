import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { artifactName, BUN_TARGETS, parseReleaseTag, parseTarget } from "./release";

const { tag, version } = parseReleaseTag(process.argv[2]);
const target = parseTarget(process.argv[3]);
const directory = resolve("dist/release");
await mkdir(directory, { recursive: true });

const build = Bun.spawn(
  [
    process.execPath,
    "build",
    "src/bin.ts",
    "--compile",
    "--minify",
    `--target=${BUN_TARGETS[target]}`,
    "--define",
    `__CAPACITIES_CLI_VERSION__=${JSON.stringify(version)}`,
    "--outfile",
    resolve(directory, artifactName(tag, target)),
  ],
  { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
);
process.exitCode = await build.exited;
