#!/usr/bin/env bun

import { BunSecretsTokenStore, UnavailableTokenStore } from "./auth/token-store";
import { createProcessRuntime } from "./cli/process-runtime";
import { runCli } from "./cli/run";
import type { TokenStore } from "./cli/runtime";

function selectTokenStore(): TokenStore {
  // Opt-out used by test/e2e/runner.ts so subprocess tests never touch the host OS keychain.
  // Intentionally supports only disabling keychain access (never silent in-memory storage).
  if (process.env.CAPACITIES_NO_KEYCHAIN === "1") {
    return new UnavailableTokenStore();
  }
  return new BunSecretsTokenStore();
}

const exitCode = await runCli(process.argv.slice(2), createProcessRuntime(selectTokenStore()));
// Set exitCode instead of calling process.exit() so buffered piped stdout/stderr finishes draining.
process.exitCode = exitCode;
