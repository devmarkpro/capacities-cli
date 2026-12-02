/**
 * Fails when bun.lock references a package host other than the public npm registry.
 *
 * Bun records no URL for packages from the default registry and records the full URL for
 * anything else. A contributor whose machine is configured for a private mirror would
 * therefore leak that mirror's host into the public lockfile, which breaks installs for
 * everyone else. This check catches that before it reaches main.
 */

import { compareCodeUnits } from "../src/core/compare";

const ALLOWED_HOSTS = new Set(["registry.npmjs.org"]);
const URL_PATTERN = /https?:\/\/([^/"'\s]+)/g;

export function findForeignHosts(lockfileText: string): string[] {
  const foreignHosts = new Set<string>();
  for (const match of lockfileText.matchAll(URL_PATTERN)) {
    const host = match[1];
    if (host !== undefined && !ALLOWED_HOSTS.has(host)) {
      foreignHosts.add(host);
    }
  }
  return [...foreignHosts].sort(compareCodeUnits);
}

if (import.meta.main) {
  const lockfilePath = process.argv[2] ?? "bun.lock";
  const foreignHosts = findForeignHosts(await Bun.file(lockfilePath).text());

  if (foreignHosts.length > 0) {
    console.error(`${lockfilePath} references hosts other than the public npm registry:`);
    for (const host of foreignHosts) {
      console.error(`  - ${host}`);
    }
    console.error("Reinstall with the registry from the project .npmrc and bunfig.toml.");
    process.exit(1);
  }

  console.log(`${lockfilePath} only uses the public npm registry.`);
}
