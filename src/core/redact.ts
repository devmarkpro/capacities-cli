const TOKEN_PREFIX = "cap-api-";
const TOKEN_PATTERN = /cap-api-[^\s"'`,;\\]+/g;

/**
 * Replaces anything that looks like a Capacities API token, plus any explicitly registered
 * runtime secrets (for example a non-standard token piped to `auth login`), keeping only the
 * public `cap-api-` prefix where applicable.
 */
export function redactTokens(text: string, secrets: readonly string[] = []): string {
  let result = text;
  for (const secret of secrets) {
    if (secret === "") continue;
    const replacement = secret.startsWith(TOKEN_PREFIX) ? `${TOKEN_PREFIX}***` : "***";
    result = result.replaceAll(secret, replacement);
  }
  return result.replace(TOKEN_PATTERN, `${TOKEN_PREFIX}***`);
}

/**
 * Recursively redacts tokens inside strings of any JSON-compatible value without round-tripping
 * through `JSON.stringify` / `JSON.parse`, so quotes, backslashes or control characters inside
 * error messages can never break serialization or crash the error handler.
 */
export function redactValue<T>(value: T, secrets: readonly string[] = []): T {
  return redactUnknown(value, new WeakSet(), secrets) as T;
}

function redactUnknown(
  value: unknown,
  ancestors: WeakSet<object>,
  secrets: readonly string[],
): unknown {
  if (typeof value === "string") {
    return redactTokens(value, secrets);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (ancestors.has(value)) {
    return "[Circular]";
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactUnknown(item, ancestors, secrets));
    }

    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const safeKey = redactTokens(key, secrets);
      Object.defineProperty(out, safeKey, {
        value: redactUnknown(entry, ancestors, secrets),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}
