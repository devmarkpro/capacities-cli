import { describe, expect, test } from "bun:test";
import { CliError } from "../core/errors";
import { ExitCode } from "../core/exit-codes";
import type { Warning } from "../core/output";
import {
  type BunSecretsLike,
  BunSecretsTokenStore,
  KeychainAccessError,
  KeychainUnavailableError,
  MemoryTokenStore,
  requireToken,
  resolveOptionalToken,
  UnavailableTokenStore,
} from "./token-store";

async function captureError(action: () => unknown): Promise<CliError> {
  try {
    await action();
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error("expected a CliError");
}

describe("token resolution", () => {
  test("CAPACITIES_API_TOKEN takes precedence over the keychain", async () => {
    const store = new MemoryTokenStore("cap-api-keychain");

    const resolved = await requireToken({ CAPACITIES_API_TOKEN: "cap-api-env" }, store);

    expect(resolved).toEqual({ token: "cap-api-env", source: "env" });
  });

  test("falls back to the keychain when CAPACITIES_API_TOKEN is unset or blank", async () => {
    const store = new MemoryTokenStore("cap-api-keychain");

    expect(await requireToken({}, store)).toEqual({
      token: "cap-api-keychain",
      source: "keychain",
    });
    expect(await requireToken({ CAPACITIES_API_TOKEN: "   " }, store)).toEqual({
      token: "cap-api-keychain",
      source: "keychain",
    });
  });

  test("fails with auth_required (exit code 3) and actionable nextSteps when no token exists", async () => {
    const store = new MemoryTokenStore();

    const error = await captureError(() => requireToken({}, store));

    expect(error.code).toBe("auth_required");
    expect(error.exitCode).toBe(ExitCode.Auth);
    expect(error.hint).toContain("CAPACITIES_API_TOKEN");
    expect(error.hint).toContain("capacities auth login");
    expect(error.nextSteps?.[0]?.command).toBe("capacities auth login");
  });

  test("works with CAPACITIES_API_TOKEN even when no keychain is available", async () => {
    const store = new UnavailableTokenStore();

    const resolved = await requireToken({ CAPACITIES_API_TOKEN: "cap-api-headless" }, store);

    expect(resolved).toEqual({ token: "cap-api-headless", source: "env" });
  });

  test("returns undefined (then auth_required) when keychain is unavailable and env var is unset", async () => {
    const store = new UnavailableTokenStore();

    expect(await resolveOptionalToken({}, store)).toBeUndefined();
    const error = await captureError(() => requireToken({}, store));
    expect(error.code).toBe("auth_required");
    expect(error.exitCode).toBe(ExitCode.Auth);
  });
});

describe("BunSecretsTokenStore", () => {
  test("reads, writes and deletes via the secrets backend", async () => {
    let saved: string | null = null;
    const fakeSecrets: BunSecretsLike = {
      get: async () => saved,
      set: async ({ value }) => {
        saved = value;
      },
      delete: async () => {
        const existed = saved !== null;
        saved = null;
        return existed;
      },
    };
    const store = new BunSecretsTokenStore(fakeSecrets);

    expect(await store.get()).toBeUndefined();
    expect(await store.delete()).toBeFalse();

    await store.set("cap-api-abc");
    expect(await store.get()).toBe("cap-api-abc");
    expect(await store.delete()).toBeTrue();
    expect(await store.get()).toBeUndefined();
  });

  test("converts missing-service errors to KeychainUnavailableError and locked/denied errors to KeychainAccessError", async () => {
    const missingService: BunSecretsLike = {
      get: async () => {
        throw new Error("DBus secret service not running");
      },
      set: async () => {
        throw new Error("DBus secret service not running");
      },
      delete: async () => {
        throw new Error("DBus secret service not running");
      },
    };
    const unavailableStore = new BunSecretsTokenStore(missingService);

    await expect(unavailableStore.get()).rejects.toBeInstanceOf(KeychainUnavailableError);
    await expect(unavailableStore.set("cap-api-abc")).rejects.toBeInstanceOf(
      KeychainUnavailableError,
    );
    await expect(unavailableStore.delete()).rejects.toBeInstanceOf(KeychainUnavailableError);

    const lockedKeychain: BunSecretsLike = {
      get: async () => {
        throw new Error("User interaction is not allowed (keychain locked)");
      },
      set: async () => {
        throw new Error("User interaction is not allowed (keychain locked)");
      },
      delete: async () => {
        throw new Error("User interaction is not allowed (keychain locked)");
      },
    };
    const lockedStore = new BunSecretsTokenStore(lockedKeychain);

    await expect(lockedStore.get()).rejects.toBeInstanceOf(KeychainAccessError);

    const warnings: Warning[] = [];
    expect(await resolveOptionalToken({}, lockedStore, (w) => warnings.push(w))).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.code).toBe("keychain_read_failed");
  });
});
