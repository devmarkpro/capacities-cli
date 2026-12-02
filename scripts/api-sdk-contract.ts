export function sdkExtractionError(detail: string): never {
  throw new Error(
    `SDK extraction failed: ${detail}. Review the SDK bundle and update the adapter.`,
  );
}

function contractTokens(source: string): string[] {
  const start = source.match(/^(?:var|const) publicApiContract = /m);
  if (start?.index === undefined) sdkExtractionError("publicApiContract is absent");
  const tokenPattern =
    /\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|[{}()[\]:,.-]/gy;
  tokenPattern.lastIndex = start.index + start[0].length;
  const tokens: string[] = [];
  const stack: string[] = [];
  const opening: Record<string, string> = { "}": "{", ")": "(", "]": "[" };
  while (tokenPattern.lastIndex < source.length) {
    const match = tokenPattern.exec(source);
    if (!match) sdkExtractionError("unsupported token in publicApiContract");
    const token = match[0];
    if (/^\s/.test(token) || token.startsWith("/")) continue;
    if (token.startsWith("`") && token.includes("${")) {
      sdkExtractionError("template interpolation in publicApiContract is unsupported");
    }
    tokens.push(token);
    if (tokens.length === 1 && token !== "{")
      sdkExtractionError("contract must be an object literal");
    if (["{", "(", "["].includes(token)) stack.push(token);
    else if (Object.hasOwn(opening, token) && stack.pop() !== opening[token]) {
      sdkExtractionError("unbalanced contract delimiters");
    }
    if (!stack.length) {
      if (!/^\s*;/.test(source.slice(tokenPattern.lastIndex))) {
        sdkExtractionError("contract must end with its object literal");
      }
      return tokens;
    }
  }
  return sdkExtractionError("unterminated publicApiContract");
}

function objectEntries(tokens: string[]): Map<string, string[]> {
  if (tokens[0] !== "{" || tokens.at(-1) !== "}") {
    sdkExtractionError("contract groups and paths must be object literals");
  }
  const entries = new Map<string, string[]>();
  let cursor = 1;
  while (cursor < tokens.length - 1) {
    const keyToken = tokens[cursor];
    let key: string;
    if (keyToken?.startsWith('"')) {
      try {
        key = JSON.parse(keyToken) as string;
      } catch {
        return sdkExtractionError("unsupported contract property string");
      }
    } else if (keyToken && /^[A-Za-z_$][\w$]*$/.test(keyToken)) key = keyToken;
    else
      return sdkExtractionError(
        "unsupported contract member (aliases, computed keys and spreads are not supported)",
      );
    if (tokens[cursor + 1] !== ":") sdkExtractionError(`missing colon after ${key}`);
    if (entries.has(key)) sdkExtractionError(`duplicate contract member ${key}`);
    cursor += 2;
    const valueStart = cursor;
    let depth = 0;
    while (cursor < tokens.length - 1) {
      const token = tokens[cursor];
      if (depth === 0 && token === ",") break;
      if (token && ["{", "(", "["].includes(token)) depth++;
      else if (token && ["}", ")", "]"].includes(token)) depth--;
      if (depth < 0) sdkExtractionError("unexpected closing contract delimiter");
      cursor++;
    }
    if (cursor === valueStart || depth !== 0)
      sdkExtractionError(`invalid contract value for ${key}`);
    entries.set(key, tokens.slice(valueStart, cursor));
    if (tokens[cursor] === ",") cursor++;
  }
  return entries;
}

export function extractContractRoutes(
  source: string,
): Record<string, Record<string, string | null>> {
  const routes: Record<string, Record<string, string | null>> = {};
  const paths = new Set<string>();
  const pathEntries = [...objectEntries(contractTokens(source)).values()].flatMap((group) => [
    ...objectEntries(group),
  ]);
  for (const [path] of pathEntries) {
    if (!/^\/[A-Za-z0-9/{}:_.-]*$/.test(path))
      sdkExtractionError(`unsupported endpoint path ${path}`);
    if (paths.has(path)) sdkExtractionError(`duplicate endpoint path ${path}`);
    paths.add(path);
  }
  for (const [path, value] of pathEntries) {
    const methods = objectEntries(value);
    if (!methods.size) sdkExtractionError(`empty endpoint path ${path}`);
    for (const [method, definition] of methods) {
      const key = `${method.toUpperCase()} ${path}`;
      if (
        !["get", "post", "put", "patch", "delete", "head", "options"].includes(method) ||
        definition[0] !== "defineContract" ||
        definition[1] !== "(" ||
        definition.at(-1) !== ")"
      ) {
        sdkExtractionError(`unsupported endpoint definition for ${key}`);
      }
      const fields = objectEntries(definition.slice(2, -1));
      const bindings: Record<string, string | null> = {};
      for (const name of ["requestParams", "requestBody", "responseBody"]) {
        const expression = fields.get(name);
        if (expression?.length === 2 && expression[0] === "void" && expression[1] === "0") {
          bindings[name] = null;
        } else if (expression?.length === 1 && /^[A-Za-z_$][\w$]*$/.test(expression[0] ?? "")) {
          bindings[name] = expression[0] ?? null;
        } else sdkExtractionError(`missing or unsupported ${name} for ${key}`);
      }
      routes[key] = bindings;
    }
  }
  if (!Object.keys(routes).length) sdkExtractionError("no endpoint definitions recognized");
  return routes;
}
