const TOKEN_PREFIX = "cap-api-";
const TOKEN_PATTERN = /cap-api-[^\s"'`,;\\]+/g;

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isSchemeChar(code: number): boolean {
  return (
    isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 43 || code === 45 || code === 46
  );
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end--;
  }
  return value.slice(0, end);
}

function findAuthorityEnd(text: string, start: number, stopAtWhitespaceAndQuotes: boolean): number {
  let i = start;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 47 || code === 63 || code === 35 || code === 92) {
      break;
    }
    if (stopAtWhitespaceAndQuotes && (code <= 32 || code === 34 || code === 39 || code === 96)) {
      break;
    }
    i++;
  }
  return i;
}

function hasValidSchemeAt(text: string, sepIndex: number): boolean {
  if (sepIndex <= 0 || !isAsciiLetter(text.charCodeAt(0))) {
    return false;
  }
  for (let i = 1; i < sepIndex; i++) {
    if (!isSchemeChar(text.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}

function findSchemeStartBefore(text: string, sepIndex: number): number {
  let start = sepIndex;
  while (start > 0 && isSchemeChar(text.charCodeAt(start - 1))) {
    start--;
  }
  while (start < sepIndex && !isAsciiLetter(text.charCodeAt(start))) {
    start++;
  }
  return start < sepIndex ? start : -1;
}

function maskInlineUrlCredentials(text: string): string {
  let sep = text.indexOf("://");
  if (sep === -1) {
    return text;
  }

  let cursor = 0;
  const chunks: string[] = [];
  while (sep !== -1) {
    const schemeStart = findSchemeStartBefore(text, sep);
    const authStart = sep + 3;
    const authEnd = findAuthorityEnd(text, authStart, true);
    if (schemeStart !== -1 && authEnd > authStart) {
      const atIndex = text.lastIndexOf("@", authEnd - 1);
      if (atIndex >= authStart) {
        chunks.push(text.slice(cursor, authStart), "***@");
        cursor = atIndex + 1;
        sep = text.indexOf("://", authEnd);
        continue;
      }
    }
    sep = text.indexOf("://", Math.max(authEnd, authStart));
  }

  if (chunks.length === 0) {
    return text;
  }
  chunks.push(text.slice(cursor));
  return chunks.join("");
}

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
  return result.replaceAll(TOKEN_PATTERN, `${TOKEN_PREFIX}***`);
}

/**
 * Recursively redacts tokens inside strings of any JSON-compatible value without round-tripping
 * through `JSON.stringify` / `JSON.parse`, so quotes, backslashes or control characters inside
 * error messages can never break serialization or crash the error handler.
 */
export function redactValue<T>(value: T, secrets: readonly string[] = []): T {
  return mapStringsUnknown(value, (text) => redactTokens(text, secrets), new WeakSet()) as T;
}

/**
 * Masks any embedded `userinfo@` credentials inside a URL string while preserving paths and
 * query parameters. Works for both parseable and malformed URLs (including `@` in passwords).
 */
export function maskUrlCredentials(rawUrl: string): string {
  const sep = rawUrl.indexOf("://");
  if (hasValidSchemeAt(rawUrl, sep)) {
    const authStart = sep + 3;
    const authEnd = findAuthorityEnd(rawUrl, authStart, false);
    const atIndex = authEnd > authStart ? rawUrl.lastIndexOf("@", authEnd - 1) : -1;
    if (atIndex >= authStart) {
      return `${rawUrl.slice(0, authStart)}***@${rawUrl.slice(atIndex + 1)}`;
    }
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username !== "" || parsed.password !== "") {
      parsed.username = "***";
      parsed.password = "";
      return stripTrailingSlashes(parsed.toString());
    }
  } catch {
    // Non-URL strings without authority userinfo are returned unchanged.
  }
  return rawUrl;
}

/**
 * Replaces both exact occurrences of `rawUrl` and any inline URLs containing `userinfo@`
 * credentials (for example normalized, case-folded, or port-stripped URLs) with masked values.
 */
export function maskUrlInString(
  text: string,
  rawUrl: string | undefined,
  maskedUrl: string,
): string {
  let result = text;
  if (rawUrl !== undefined && rawUrl !== maskedUrl) {
    result = result.replaceAll(rawUrl, maskedUrl);
  }
  return maskInlineUrlCredentials(result);
}

/**
 * Recursively masks URL credentials inside strings and object keys of any JSON-compatible value.
 */
export function maskUrlInValue<T>(value: T, rawUrl: string | undefined, maskedUrl: string): T {
  return mapStringsUnknown(
    value,
    (text) => maskUrlInString(text, rawUrl, maskedUrl),
    new WeakSet(),
  ) as T;
}

function mapStringsUnknown(
  value: unknown,
  transform: (text: string) => string,
  ancestors: WeakSet<object>,
): unknown {
  if (typeof value === "string") {
    return transform(value);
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
      return value.map((item) => mapStringsUnknown(item, transform, ancestors));
    }

    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const safeKey = transform(key);
      Object.defineProperty(out, safeKey, {
        value: mapStringsUnknown(entry, transform, ancestors),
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
