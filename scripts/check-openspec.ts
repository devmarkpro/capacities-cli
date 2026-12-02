#!/usr/bin/env bun

const PINNED_OPENSPEC_PACKAGE = "@fission-ai/openspec@2.0.0";

function resolveOpenspecCommand(): string[] {
  const localBinary = Bun.which("openspec");
  if (localBinary !== null) {
    return [localBinary];
  }
  return ["bunx", PINNED_OPENSPEC_PACKAGE];
}

function runValidation(baseCommand: readonly string[], args: readonly string[]): void {
  const result = Bun.spawnSync([...baseCommand, ...args], {
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) {
    process.exit(result.exitCode);
  }
}

if (import.meta.main) {
  const baseCommand = resolveOpenspecCommand();
  runValidation(baseCommand, ["validate", "--all", "--strict"]);
  runValidation(baseCommand, ["validate", "--archived", "--strict"]);
}
