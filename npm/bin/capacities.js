#!/usr/bin/env node

const { spawn } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { constants: osConstants } = require("node:os");
const { dirname, join } = require("node:path");

const RELEASES_URL = "https://github.com/devmarkpro/capacities-cli/releases";

const PLATFORMS = {
  "darwin:arm64": {
    pkg: "@devmarkpro/capacities-cli-darwin-arm64",
    bin: "capacities",
  },
  "darwin:x64": {
    pkg: "@devmarkpro/capacities-cli-darwin-x64",
    bin: "capacities",
  },
  "linux:x64": {
    pkg: "@devmarkpro/capacities-cli-linux-x64",
    bin: "capacities",
  },
  "linux:arm64": {
    pkg: "@devmarkpro/capacities-cli-linux-arm64",
    bin: "capacities",
  },
  "win32:x64": {
    pkg: "@devmarkpro/capacities-cli-windows-x64",
    bin: "capacities.exe",
  },
};

function isTextOutputRequested(args) {
  let sawText = false;
  let sawStructured = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") break;
    if (arg === "--pretty") {
      sawText = true;
    } else if (arg === "--json") {
      sawStructured = true;
    } else if (arg === "--output" && i + 1 < args.length) {
      i += 1;
      const mode = args[i];
      if (mode === "text") sawText = true;
      else if (mode === "json" || mode === "ndjson") sawStructured = true;
    } else if (arg === "--output=text") {
      sawText = true;
    } else if (arg === "--output=json" || arg === "--output=ndjson") {
      sawStructured = true;
    }
  }
  return sawText && !sawStructured;
}

function writeLauncherError(stderr, args, message, hint, details) {
  if (isTextOutputRequested(args)) {
    stderr.write(`Error [unsupported_platform]: ${message}\nHint: ${hint}\n`);
    return;
  }
  const payload = {
    error: {
      code: "unsupported_platform",
      message,
      exitCode: 1,
      retryable: false,
      hint,
      details,
    },
  };
  stderr.write(`${JSON.stringify(payload)}\n`);
}

function readPackageJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function readMetaVersion() {
  try {
    const pkg = readPackageJsonFile(join(__dirname, "..", "package.json"));
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

async function runLauncher(options) {
  const opts = options || {};
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const args = opts.args ?? process.argv.slice(2);
  const stderr = opts.stderr ?? process.stderr;
  const resolvePackage = opts.resolvePackage ?? ((specifier) => require.resolve(specifier));
  const readPackageJson = opts.readPackageJson ?? readPackageJsonFile;
  const expectedVersion =
    opts.expectedVersion !== undefined ? opts.expectedVersion : readMetaVersion();
  const spawnChild = opts.spawn ?? spawn;
  const killSelf = opts.killSelf ?? ((signal) => process.kill(process.pid, signal));
  const platformKey = `${platform}:${arch}`;
  const entry = Object.hasOwn(PLATFORMS, platformKey) ? PLATFORMS[platformKey] : undefined;

  if (!entry) {
    writeLauncherError(
      stderr,
      args,
      `No prebuilt capacities binary is available for ${platform}/${arch}.`,
      `Install a standalone release or build from source via ${RELEASES_URL}`,
      {
        platform,
        arch,
        supportedPlatforms: Object.keys(PLATFORMS),
        releasesUrl: RELEASES_URL,
      },
    );
    return 1;
  }

  let packageJsonPath;
  try {
    packageJsonPath = resolvePackage(`${entry.pkg}/package.json`);
  } catch (error) {
    const reason =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "MODULE_NOT_FOUND";
    writeLauncherError(
      stderr,
      args,
      `Missing platform binary package ${entry.pkg} for ${platform}/${arch}.`,
      `Reinstall @devmarkpro/capacities-cli with optional dependencies enabled (do not use --no-optional or --omit=optional), or download a binary from ${RELEASES_URL}`,
      {
        platform,
        arch,
        packageName: entry.pkg,
        errorCode: reason,
        releasesUrl: RELEASES_URL,
      },
    );
    return 1;
  }

  if (expectedVersion === null) {
    writeLauncherError(
      stderr,
      args,
      "Unable to verify installed @devmarkpro/capacities-cli package version.",
      `Reinstall @devmarkpro/capacities-cli or download a standalone binary from ${RELEASES_URL}`,
      {
        platform,
        arch,
        packageName: entry.pkg,
        errorCode: "INVALID_META_MANIFEST",
        releasesUrl: RELEASES_URL,
      },
    );
    return 1;
  }

  let resolvedVersion = null;
  try {
    const resolvedPkg = readPackageJson(packageJsonPath);
    resolvedVersion = typeof resolvedPkg.version === "string" ? resolvedPkg.version : null;
  } catch {
    resolvedVersion = null;
  }
  if (resolvedVersion !== expectedVersion) {
    writeLauncherError(
      stderr,
      args,
      `Platform binary package ${entry.pkg} version mismatch (expected ${expectedVersion}, found ${resolvedVersion ?? "unknown"}).`,
      `Reinstall @devmarkpro/capacities-cli@${expectedVersion} with optional dependencies enabled, or download a binary from ${RELEASES_URL}`,
      {
        platform,
        arch,
        packageName: entry.pkg,
        expectedVersion,
        resolvedVersion,
        errorCode: "VERSION_MISMATCH",
        releasesUrl: RELEASES_URL,
      },
    );
    return 1;
  }

  const binPath = join(dirname(packageJsonPath), "bin", entry.bin);
  const reportSpawnError = (error) => {
    const errorCode =
      error && typeof error === "object" && "code" in error ? String(error.code) : "SPAWN_FAILED";
    const linuxLibcNote =
      platform === "linux" && errorCode === "ENOENT"
        ? " Linux binaries require glibc (Alpine/musl is not supported)."
        : "";
    writeLauncherError(
      stderr,
      args,
      `Failed to execute capacities binary for ${platform}/${arch} (${errorCode}).${linuxLibcNote}`,
      `Reinstall @devmarkpro/capacities-cli or build from source via ${RELEASES_URL}`,
      {
        platform,
        arch,
        packageName: entry.pkg,
        errorCode,
        releasesUrl: RELEASES_URL,
      },
    );
  };

  return new Promise((resolveExit) => {
    let settled = false;
    let child;
    try {
      child = spawnChild(binPath, args, {
        stdio: "inherit",
        windowsHide: true,
      });
    } catch (error) {
      reportSpawnError(error);
      resolveExit(1);
      return;
    }

    const ignoreSigint = () => {};
    const forwardSigterm = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        // Child already exited.
      }
    };
    const forwardSighup = () => {
      try {
        child.kill("SIGHUP");
      } catch {
        // Child already exited.
      }
    };

    const cleanup = () => {
      process.off("SIGINT", ignoreSigint);
      process.off("SIGTERM", forwardSigterm);
      process.off("SIGHUP", forwardSighup);
    };

    const finish = (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolveExit(code);
    };

    process.on("SIGINT", ignoreSigint);
    process.on("SIGTERM", forwardSigterm);
    process.on("SIGHUP", forwardSighup);

    child.once("error", (error) => {
      reportSpawnError(error);
      finish(1);
    });

    child.once("exit", (code, signal) => {
      if (signal) {
        cleanup();
        killSelf(signal);
        const signalNumber = osConstants.signals[signal];
        finish(typeof signalNumber === "number" ? 128 + signalNumber : 1);
        return;
      }
      finish(typeof code === "number" ? code : 1);
    });
  });
}

if (require.main === module) {
  runLauncher().then((code) => {
    process.exitCode = code;
  });
}

module.exports = {
  PLATFORMS,
  isTextOutputRequested,
  runLauncher,
};
