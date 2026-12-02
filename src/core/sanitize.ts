/**
 * Strips ANSI/VT terminal escape sequences (CSI, OSC, DCS, SOS, PM, APC, two-byte ESC sequences)
 * and unsafe control characters from untrusted strings before writing them to text output.
 * Preserves normal whitespace (`\n`, `\r`, `\t`).
 */
const CODE_BEL = 0x07;
const CODE_TAB = 0x09;
const CODE_LF = 0x0a;
const CODE_CR = 0x0d;
const CODE_ESC = 0x1b;
const CODE_BACKSLASH = 0x5c;
const CODE_CSI_C1 = 0x9b;

function isUnsafeControlCode(code: number): boolean {
  if (code === CODE_TAB || code === CODE_LF || code === CODE_CR) {
    return false;
  }
  return code < 0x20 || (code >= 0x7f && code <= 0x9f);
}

function consumeCsiTail(text: string, start: number): number | undefined {
  let index = start;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code < 0x30 || code > 0x3f) break;
    index++;
  }
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code > 0x2f) break;
    index++;
  }
  if (index < text.length) {
    const finalByte = text.charCodeAt(index);
    if (finalByte >= 0x40 && finalByte <= 0x7e) {
      return index + 1;
    }
  }
  return undefined;
}

function consumeOscSequence(text: string, start: number): number | undefined {
  let index = start;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === CODE_BEL) {
      return index + 1;
    }
    if (code === CODE_ESC) {
      return index + 1 < text.length && text.charCodeAt(index + 1) === CODE_BACKSLASH
        ? index + 2
        : undefined;
    }
    index++;
  }
  return undefined;
}

function consumeStringSequence(text: string, start: number): number | undefined {
  let index = start;
  while (index < text.length) {
    if (text.charCodeAt(index) === CODE_ESC) {
      return index + 1 < text.length && text.charCodeAt(index + 1) === CODE_BACKSLASH
        ? index + 2
        : undefined;
    }
    index++;
  }
  return undefined;
}

function consumeEscapeSequence(text: string, escIndex: number): number {
  if (escIndex + 1 >= text.length) {
    return escIndex + 1;
  }
  const next = text.charCodeAt(escIndex + 1);
  if (next === 0x5b) {
    return consumeCsiTail(text, escIndex + 2) ?? escIndex + 1;
  }
  if (next === 0x5d) {
    return consumeOscSequence(text, escIndex + 2) ?? escIndex + 2;
  }
  if (next === 0x50 || next === 0x58 || next === 0x5e || next === 0x5f) {
    return consumeStringSequence(text, escIndex + 2) ?? escIndex + 2;
  }
  if ((next >= 0x40 && next <= 0x5a) || (next >= 0x5c && next <= 0x5f)) {
    return escIndex + 2;
  }
  return escIndex + 1;
}

export function sanitizeTerminalText(text: string): string {
  const chunks: string[] = [];
  let safeStart = 0;
  let index = 0;

  while (index < text.length) {
    const code = text.charCodeAt(index);
    let nextIndex: number | undefined;

    if (code === CODE_ESC) {
      nextIndex = consumeEscapeSequence(text, index);
    } else if (code === CODE_CSI_C1) {
      nextIndex = consumeCsiTail(text, index + 1) ?? index + 1;
    } else if (isUnsafeControlCode(code)) {
      nextIndex = index + 1;
    }

    if (nextIndex === undefined) {
      index++;
      continue;
    }

    if (index > safeStart) {
      chunks.push(text.slice(safeStart, index));
    }
    index = nextIndex;
    safeStart = nextIndex;
  }

  if (safeStart === 0) {
    return text;
  }
  if (safeStart < text.length) {
    chunks.push(text.slice(safeStart));
  }
  return chunks.join("");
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
