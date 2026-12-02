/**
 * Strips ANSI/VT terminal escape sequences (CSI, OSC, DCS, SOS, PM, APC, two-byte ESC sequences)
 * and unsafe control characters from untrusted strings before writing them to text output.
 * Preserves normal whitespace (`\n`, `\r`, `\t`).
 */
const ANSI_ESCAPE_PATTERN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal escape sequences is the point
  /\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-?]*[ -/]*[@-~]|[PX^_][^\u001b]*\u001b\\|[@-Z\\-_])|\u009b[0-?]*[ -/]*[@-~]/g;

const UNSAFE_CONTROL_PATTERN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

export function sanitizeTerminalText(text: string): string {
  return text.replace(ANSI_ESCAPE_PATTERN, "").replace(UNSAFE_CONTROL_PATTERN, "");
}

/** Recursively sanitizes all strings inside a value before handing it to a text renderer. */
export function sanitizeTerminalValue<T>(value: T): T {
  return sanitizeUnknown(value, new WeakSet()) as T;
}

function sanitizeUnknown(value: unknown, ancestors: WeakSet<object>): unknown {
  if (typeof value === "string") {
    return sanitizeTerminalText(value);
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
      return value.map((item) => sanitizeUnknown(item, ancestors));
    }

    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      Object.defineProperty(out, sanitizeTerminalText(key), {
        value: sanitizeUnknown(entry, ancestors),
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
