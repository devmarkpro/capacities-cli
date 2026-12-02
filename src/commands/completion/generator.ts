import { z } from "zod";
import { type AnyCommandDefinition, commandSupportsDryRun } from "../../cli/command";
import {
  CLI_NAME,
  DATA_OPTION,
  DRY_RUN_OPTION,
  GLOBAL_OPTIONS,
  type OptionMetadata,
  YES_OPTION,
} from "../../cli/constants";
import type { GroupMetadata } from "../../cli/manifest";
import { compareCodeUnits } from "../../core/compare";
import { OUTPUT_MODES } from "../../core/context";
import type { JsonSchema } from "../../core/fields";

export const COMPLETION_SHELLS = ["bash", "zsh", "fish", "powershell"] as const;
export type CompletionShell = (typeof COMPLETION_SHELLS)[number];

export interface CompletionOptionSpec {
  readonly longFlag: string;
  readonly shortFlag?: string;
  readonly description: string;
  readonly takesValue: boolean;
  readonly repeatable: boolean;
  readonly valuePlaceholder?: string;
  readonly values: readonly string[];
}

export interface CompletionNode {
  readonly path: readonly string[];
  readonly key: string;
  readonly name: string;
  readonly summary: string;
  readonly isCommand: boolean;
  readonly children: readonly CompletionNode[];
  readonly options: readonly CompletionOptionSpec[];
  readonly positionalValues: readonly string[];
}

export interface CompletionTree {
  readonly root: CompletionNode;
  readonly globalOptions: readonly CompletionOptionSpec[];
  readonly valueFlags: readonly string[];
  readonly nodes: readonly CompletionNode[];
}

export interface GenerateCompletionOptions {
  readonly commands: readonly AnyCommandDefinition[];
  readonly groupSummaries?: Readonly<Record<string, GroupMetadata>>;
}

const HELP_OPTION: OptionMetadata = {
  flags: "-h, --help",
  name: "help",
  description: "Display help for command.",
  type: "boolean",
};

const VERSION_OPTION: OptionMetadata = {
  flags: "-V, --version",
  name: "version",
  description: "Print the CLI version.",
  type: "boolean",
};

interface MutableNode {
  readonly path: readonly string[];
  readonly name: string;
  summary: string;
  isCommand: boolean;
  readonly children: Map<string, MutableNode>;
  options: CompletionOptionSpec[];
  positionalValues: string[];
}

export function generateCompletionScript(
  shell: CompletionShell,
  options: GenerateCompletionOptions,
): string {
  const tree = buildCompletionTree(options);
  switch (shell) {
    case "bash":
      return renderBashCompletion(tree);
    case "zsh":
      return renderZshCompletion(tree);
    case "fish":
      return renderFishCompletion(tree);
    case "powershell":
      return renderPowerShellCompletion(tree);
  }
}

function ensureGroupPath(
  root: MutableNode,
  segments: readonly string[],
  groupSummaries: Readonly<Record<string, GroupMetadata>>,
): MutableNode {
  let cursor = root;
  const prefix: string[] = [];

  for (const segment of segments) {
    prefix.push(segment);
    const groupKey = prefix.join(" ");
    let group = cursor.children.get(segment);
    if (group === undefined) {
      group = {
        path: [...prefix],
        name: segment,
        summary: groupSummaries[groupKey]?.summary ?? `Commands for ${groupKey}.`,
        isCommand: false,
        children: new Map(),
        options: [],
        positionalValues: [],
      };
      cursor.children.set(segment, group);
    }
    cursor = group;
  }

  return cursor;
}

function insertCommandNode(
  root: MutableNode,
  def: AnyCommandDefinition,
  groupSummaries: Readonly<Record<string, GroupMetadata>>,
): void {
  const leafName = def.path.at(-1);
  if (leafName === undefined) {
    return;
  }

  const parent = ensureGroupPath(root, def.path.slice(0, -1), groupSummaries);
  const inputSchema = z.toJSONSchema(def.input, {
    io: "input",
    unrepresentable: "any",
  }) as JsonSchema;

  const effectiveOptions = collectEffectiveOptions(def, inputSchema);
  const positionalValues = collectPositionalEnumValues(def, inputSchema);

  const existing = parent.children.get(leafName);
  if (existing !== undefined) {
    existing.summary = def.summary;
    existing.isCommand = true;
    existing.options = effectiveOptions;
    existing.positionalValues = positionalValues;
    return;
  }

  parent.children.set(leafName, {
    path: [...def.path],
    name: leafName,
    summary: def.summary,
    isCommand: true,
    children: new Map(),
    options: effectiveOptions,
    positionalValues,
  });
}

function freezeCompletionNode(
  node: MutableNode,
  flatNodes: CompletionNode[],
  valueFlagSet: Set<string>,
): CompletionNode {
  const frozenChildren = [...node.children.values()]
    .sort((left, right) => compareCodeUnits(left.name, right.name))
    .map((child) => freezeCompletionNode(child, flatNodes, valueFlagSet));
  const sortedOptions = [...node.options].sort((left, right) =>
    compareCodeUnits(left.longFlag, right.longFlag),
  );
  for (const option of sortedOptions) {
    addValueFlagTokens(option, valueFlagSet);
  }
  const frozen: CompletionNode = {
    path: node.path,
    key: node.path.join(" "),
    name: node.name,
    summary: node.summary,
    isCommand: node.isCommand,
    children: frozenChildren,
    options: sortedOptions,
    positionalValues: [...new Set(node.positionalValues)].sort(compareCodeUnits),
  };
  flatNodes.push(frozen);
  return frozen;
}

export function buildCompletionTree(options: GenerateCompletionOptions): CompletionTree {
  const groupSummaries = options.groupSummaries ?? {};
  const root: MutableNode = {
    path: [],
    name: CLI_NAME,
    summary: "Agent-friendly command line interface for the Capacities API.",
    isCommand: false,
    children: new Map(),
    options: [parseOptionMetadata(VERSION_OPTION)],
    positionalValues: [],
  };

  for (const def of options.commands) {
    insertCommandNode(root, def, groupSummaries);
  }

  const globalOptions = [...GLOBAL_OPTIONS, HELP_OPTION]
    .map((opt) =>
      parseOptionMetadata(
        opt,
        opt.name === "output" ? [...OUTPUT_MODES].sort(compareCodeUnits) : [],
      ),
    )
    .sort((left, right) => compareCodeUnits(left.longFlag, right.longFlag));

  const valueFlagSet = new Set<string>();
  for (const option of globalOptions) {
    addValueFlagTokens(option, valueFlagSet);
  }

  const flatNodes: CompletionNode[] = [];
  const frozenRoot = freezeCompletionNode(root, flatNodes, valueFlagSet);
  flatNodes.sort((left, right) => compareCodeUnits(left.key, right.key));

  return {
    root: frozenRoot,
    globalOptions,
    valueFlags: [...valueFlagSet].sort(compareCodeUnits),
    nodes: flatNodes,
  };
}

function collectEffectiveOptions(
  def: AnyCommandDefinition,
  inputSchema: JsonSchema,
): CompletionOptionSpec[] {
  const rawOptions: OptionMetadata[] = [...(def.options ?? [])];
  if (def.acceptsData === true) {
    rawOptions.push(DATA_OPTION);
  }
  if (commandSupportsDryRun(def)) {
    rawOptions.push(DRY_RUN_OPTION);
  }
  if (def.effect === "destructive") {
    rawOptions.push(YES_OPTION);
  }

  return rawOptions
    .map((opt) => {
      const fieldName = opt.field ?? opt.name;
      const enumValues = extractSchemaEnumValues(inputSchema, fieldName);
      return parseOptionMetadata(opt, enumValues);
    })
    .sort((left, right) => compareCodeUnits(left.longFlag, right.longFlag));
}

function collectPositionalEnumValues(def: AnyCommandDefinition, inputSchema: JsonSchema): string[] {
  const firstArg = def.arguments?.[0];
  if (firstArg === undefined) {
    return [];
  }
  return extractSchemaEnumValues(inputSchema, firstArg.name);
}

function extractDelimitedPlaceholder(
  flags: string,
  open: string,
  close: string,
): { readonly index: number; readonly value: string } | undefined {
  let start = flags.indexOf(open);
  while (start !== -1) {
    const end = flags.indexOf(close, start + 1);
    if (end === -1) {
      return undefined;
    }
    if (end > start + 1) {
      return { index: start, value: flags.slice(start + 1, end) };
    }
    start = flags.indexOf(open, end + 1);
  }
  return undefined;
}

function extractValuePlaceholder(flags: string): string | undefined {
  const angle = extractDelimitedPlaceholder(flags, "<", ">");
  const square = extractDelimitedPlaceholder(flags, "[", "]");
  if (angle === undefined) {
    return square?.value;
  }
  if (square === undefined) {
    return angle.value;
  }
  return angle.index < square.index ? angle.value : square.value;
}

function parseOptionMetadata(
  option: OptionMetadata,
  values: readonly string[] = [],
): CompletionOptionSpec {
  const tokens = option.flags.split(/[\s,]+/).filter((token) => token.startsWith("-"));
  const longFlag =
    tokens.find((token) => token.startsWith("--")) ?? tokens[0] ?? `--${option.name}`;
  const shortFlag = tokens.find((token) => token.startsWith("-") && !token.startsWith("--"));
  const valuePlaceholder = extractValuePlaceholder(option.flags);
  const takesValue = valuePlaceholder !== undefined;

  return {
    longFlag,
    ...(shortFlag !== undefined && { shortFlag }),
    description: collapseWhitespace(option.description),
    takesValue,
    repeatable: option.repeatable === true,
    ...(valuePlaceholder !== undefined && { valuePlaceholder }),
    values: [...new Set(values)].sort(compareCodeUnits),
  };
}

function addValueFlagTokens(option: CompletionOptionSpec, target: Set<string>): void {
  if (!option.takesValue) {
    return;
  }
  target.add(option.longFlag);
  if (option.shortFlag !== undefined) {
    target.add(option.shortFlag);
  }
}

function extractSchemaEnumValues(rootSchema: JsonSchema, propertyName: string): string[] {
  const resolvedRoot = resolveRef(rootSchema, rootSchema);
  const properties = resolvedRoot.properties;
  if (!isPlainRecord(properties) || !Object.hasOwn(properties, propertyName)) {
    return [];
  }
  const propSchema = properties[propertyName];
  if (!isPlainRecord(propSchema)) {
    return [];
  }
  return collectEnumStrings(propSchema, rootSchema);
}

function collectBranchEnumStrings(
  branches: unknown,
  root: JsonSchema,
  visited: Set<JsonSchema>,
  results: string[],
): void {
  if (!Array.isArray(branches)) {
    return;
  }
  for (const branch of branches) {
    if (isPlainRecord(branch)) {
      results.push(...collectEnumStrings(branch, root, visited));
    }
  }
}

function collectCompositeEnumStrings(
  resolved: JsonSchema,
  root: JsonSchema,
  visited: Set<JsonSchema>,
  results: string[],
): void {
  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    collectBranchEnumStrings(resolved[key], root, visited, results);
  }
  if (resolved.type === "array" && isPlainRecord(resolved.items)) {
    results.push(...collectEnumStrings(resolved.items, root, visited));
  }
}

function collectEnumStrings(
  schema: JsonSchema,
  root: JsonSchema,
  visited: Set<JsonSchema> = new Set(),
): string[] {
  if (visited.has(schema)) {
    return [];
  }
  visited.add(schema);
  const resolved = resolveRef(schema, root);
  const addedResolved = resolved !== schema;
  if (addedResolved) {
    if (visited.has(resolved)) {
      visited.delete(schema);
      return [];
    }
    visited.add(resolved);
  }

  try {
    const results: string[] = [];

    if (Array.isArray(resolved.enum)) {
      for (const entry of resolved.enum) {
        if (typeof entry === "string") {
          results.push(entry);
        }
      }
    }

    if (typeof resolved.const === "string") {
      results.push(resolved.const);
    }

    collectCompositeEnumStrings(resolved, root, visited, results);

    return [...new Set(results)].sort(compareCodeUnits);
  } finally {
    if (addedResolved) {
      visited.delete(resolved);
    }
    visited.delete(schema);
  }
}

function resolveRef(schema: JsonSchema, root: JsonSchema): JsonSchema {
  const ref = schema.$ref;
  if (typeof ref !== "string" || !ref.startsWith("#/")) {
    return schema;
  }
  let target: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    target = isPlainRecord(target) && Object.hasOwn(target, part) ? target[part] : undefined;
  }
  return isPlainRecord(target) ? target : {};
}

function isPlainRecord(value: unknown): value is JsonSchema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collapseWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

function formatFlagNames(options: readonly CompletionOptionSpec[]): string[] {
  const flags: string[] = [];
  for (const option of options) {
    if (option.shortFlag !== undefined) {
      flags.push(option.shortFlag);
    }
    flags.push(option.longFlag);
  }
  return [...new Set(flags)].sort(compareCodeUnits);
}

function escapePosixSingleQuotes(text: string): string {
  return text.replaceAll("'", "'\"'\"'");
}

function escapeZshArgSpecText(text: string): string {
  return collapseWhitespace(text)
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "'\\''")
    .replaceAll(":", "\\:")
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]");
}

function escapeZshDescribeText(text: string): string {
  return collapseWhitespace(text)
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "'\\''")
    .replaceAll(":", "\\:");
}

function escapeFishSingleQuotes(text: string): string {
  return collapseWhitespace(text).replaceAll("\\", "\\\\").replaceAll("'", "\\'");
}

function escapePowerShellSingleQuotes(text: string): string {
  return collapseWhitespace(text).replaceAll("'", "''");
}

function collectPathTransitions(tree: CompletionTree): Array<{ parentKey: string; child: string }> {
  const transitions: Array<{ parentKey: string; child: string }> = [];
  for (const node of tree.nodes) {
    for (const child of node.children) {
      transitions.push({ parentKey: node.key, child: child.name });
    }
  }
  return transitions;
}

interface OptionValueCase {
  readonly cmdKey: string;
  readonly flag: string;
  readonly values: readonly string[];
}

function appendOptionValueCases(
  cmdKey: string,
  options: readonly CompletionOptionSpec[],
  cases: OptionValueCase[],
): void {
  for (const option of options) {
    if (option.values.length === 0) {
      continue;
    }
    cases.push({ cmdKey, flag: option.longFlag, values: option.values });
    if (option.shortFlag !== undefined) {
      cases.push({ cmdKey, flag: option.shortFlag, values: option.values });
    }
  }
}

function collectOptionValueCases(tree: CompletionTree): OptionValueCase[] {
  const cases: OptionValueCase[] = [];
  for (const node of tree.nodes) {
    appendOptionValueCases(node.key, node.options, cases);
  }
  appendOptionValueCases("*", tree.globalOptions, cases);
  return cases;
}

function renderBashValueCases(valueCases: readonly OptionValueCase[], lines: string[]): void {
  if (valueCases.length === 0) {
    return;
  }
  lines.push('  case "$cmd_path:$prev" in');
  for (const item of valueCases) {
    const pattern =
      item.cmdKey === "*"
        ? `*:'${escapePosixSingleQuotes(item.flag)}'`
        : `'${escapePosixSingleQuotes(`${item.cmdKey}:${item.flag}`)}'`;
    lines.push(`    ${pattern})`);
    lines.push(
      `      COMPREPLY=( $(compgen -W '${escapePosixSingleQuotes(item.values.join(" "))}' -- "$cur") )`,
    );
    lines.push("      return 0");
    lines.push("      ;;");
  }
  lines.push("  esac");
  lines.push("");
}

function renderBashNode(
  node: CompletionNode,
  globalOptions: readonly CompletionOptionSpec[],
  lines: string[],
): void {
  const subcommands = node.children.map((child) => child.name);
  const nodeFlags = formatFlagNames([...node.options, ...globalOptions]);
  let wordWords = nodeFlags;
  if (subcommands.length > 0) {
    wordWords = subcommands;
  } else if (node.positionalValues.length > 0) {
    wordWords = [...node.positionalValues];
  }

  lines.push(`    '${escapePosixSingleQuotes(node.key)}')`);
  lines.push('      if [[ "$cur" == -* ]]; then');
  lines.push(
    `        COMPREPLY=( $(compgen -W '${escapePosixSingleQuotes(nodeFlags.join(" "))}' -- "$cur") )`,
  );
  lines.push("      else");
  lines.push(
    `        COMPREPLY=( $(compgen -W '${escapePosixSingleQuotes(wordWords.join(" "))}' -- "$cur") )`,
  );
  lines.push("      fi");
  lines.push("      return 0");
  lines.push("      ;;");
}

function renderBashCompletion(tree: CompletionTree): string {
  const transitions = collectPathTransitions(tree);
  const valueCases = collectOptionValueCases(tree);
  const globalFlags = formatFlagNames(tree.globalOptions);

  const lines: string[] = [
    `# Bash completion for ${CLI_NAME} (generated dynamically from registered commands)`,
    "",
    "_capacities_completions() {",
    "  local cur prev",
    `  cur="\${COMP_WORDS[COMP_CWORD]}"`,
    '  prev=""',
    "  if [[ $COMP_CWORD -gt 0 ]]; then",
    `    prev="\${COMP_WORDS[$((COMP_CWORD - 1))]}"`,
    "  fi",
    "",
    `  local value_flags="${tree.valueFlags.join(" ")}"`,
    '  local cmd_path=""',
    "  local skip_next=0",
    "  local i=1",
    "  while [[ $i -lt $COMP_CWORD ]]; do",
    `    local word="\${COMP_WORDS[$i]}"`,
    "    if [[ $skip_next -eq 1 ]]; then",
    "      skip_next=0",
    "      i=$((i + 1))",
    "      continue",
    "    fi",
    '    if [[ "$word" == "--" ]]; then',
    "      break",
    "    fi",
    '    if [[ "$word" == *=* ]]; then',
    "      i=$((i + 1))",
    "      continue",
    "    fi",
    '    if [[ "$word" == -* ]]; then',
    '      case " $value_flags " in',
    '        *" $word "*) skip_next=1 ;;',
    "      esac",
    "      i=$((i + 1))",
    "      continue",
    "    fi",
    '    case "$cmd_path:$word" in',
  ];

  for (const transition of transitions) {
    lines.push(
      `      '${escapePosixSingleQuotes(`${transition.parentKey}:${transition.child}`)}')`,
    );
    lines.push('        if [[ -z "$cmd_path" ]]; then');
    lines.push('          cmd_path="$word"');
    lines.push("        else");
    lines.push('          cmd_path="$cmd_path $word"');
    lines.push("        fi");
    lines.push("        ;;");
  }

  lines.push("    esac");
  lines.push("    i=$((i + 1))");
  lines.push("  done");
  lines.push("");

  renderBashValueCases(valueCases, lines);

  lines.push('  case " $value_flags " in');
  lines.push('    *" $prev "*) return 0 ;;');
  lines.push("  esac");
  lines.push("");

  lines.push('  case "$cmd_path" in');
  for (const node of tree.nodes) {
    renderBashNode(node, tree.globalOptions, lines);
  }
  lines.push("    *)");
  lines.push('      if [[ "$cur" == -* ]]; then');
  lines.push(
    `        COMPREPLY=( $(compgen -W '${escapePosixSingleQuotes(globalFlags.join(" "))}' -- "$cur") )`,
  );
  lines.push("      fi");
  lines.push("      return 0");
  lines.push("      ;;");
  lines.push("  esac");
  lines.push("}");
  lines.push("");
  lines.push(`complete -o default -F _capacities_completions ${CLI_NAME}`);
  lines.push("");

  return lines.join("\n");
}

function zshFunctionName(path: readonly string[]): string {
  if (path.length === 0) {
    return "_capacities";
  }
  const suffix = path.map((segment) => segment.replaceAll(/[^a-zA-Z0-9_]/g, "_")).join("_");
  return `_capacities_cmd_${suffix}`;
}

function formatZshArgSuffix(option: CompletionOptionSpec): string {
  if (!option.takesValue) {
    return "";
  }
  const placeholder = escapeZshArgSpecText(option.valuePlaceholder ?? "value");
  if (option.values.length > 0) {
    const escapedValues = option.values.map((value) => escapeZshArgSpecText(value)).join(" ");
    return `:${placeholder}:(${escapedValues})`;
  }
  return `:${placeholder}: `;
}

function formatZshOptionSpecs(options: readonly CompletionOptionSpec[]): string[] {
  const specs: string[] = [];
  for (const option of options) {
    const desc = escapeZshArgSpecText(option.description);
    const prefix = option.repeatable ? "*" : "";
    const argSuffix = formatZshArgSuffix(option);

    specs.push(`'${prefix}${option.longFlag}[${desc}]${argSuffix}'`);
    if (option.shortFlag !== undefined) {
      specs.push(`'${prefix}${option.shortFlag}[${desc}]${argSuffix}'`);
    }
  }
  return specs;
}

function renderZshGroupNode(
  node: CompletionNode,
  optionSpecs: readonly string[],
  lines: string[],
): void {
  lines.push("  local context state state_descr line");
  lines.push("  typeset -A opt_args");
  lines.push("  local -a commands");
  lines.push("  commands=(");
  for (const child of node.children) {
    lines.push(
      `    '${escapeZshDescribeText(child.name)}:${escapeZshDescribeText(child.summary)}'`,
    );
  }
  lines.push("  )");
  lines.push("  _arguments -C \\");
  for (const spec of optionSpecs) {
    lines.push(`    ${spec} \\`);
  }
  lines.push("    '1: :->cmds' \\");
  lines.push("    '*::arg:->args'");
  lines.push('  case "$state" in');
  lines.push("    cmds)");
  lines.push(`      _describe -t commands '${CLI_NAME} commands' commands`);
  lines.push("      ;;");
  lines.push("    args)");
  lines.push('      case "$line[1]" in');
  for (const child of node.children) {
    lines.push(`        '${escapePosixSingleQuotes(child.name)}')`);
    lines.push(`          ${zshFunctionName(child.path)} "$@"`);
    lines.push("          ;;");
  }
  lines.push("      esac");
  lines.push("      ;;");
  lines.push("  esac");
}

function renderZshLeafNode(
  node: CompletionNode,
  optionSpecs: readonly string[],
  lines: string[],
): void {
  const argSpecs: string[] = [];
  if (node.positionalValues.length > 0) {
    const escapedValues = node.positionalValues.map((v) => escapeZshArgSpecText(v)).join(" ");
    argSpecs.push(`'1:value:(${escapedValues})'`);
  }
  const allSpecs = [...optionSpecs, ...argSpecs];
  if (allSpecs.length === 0) {
    lines.push("  return 0");
    return;
  }
  lines.push("  _arguments \\");
  for (const [index, spec] of allSpecs.entries()) {
    const suffix = index === allSpecs.length - 1 ? "" : " \\";
    lines.push(`    ${spec}${suffix}`);
  }
}

function renderZshCompletion(tree: CompletionTree): string {
  const lines: string[] = [
    `#compdef ${CLI_NAME}`,
    `# Zsh completion for ${CLI_NAME} (generated dynamically from registered commands)`,
    "",
  ];

  const orderedNodes = [...tree.nodes].sort((left, right) => {
    if (left.path.length !== right.path.length) {
      return right.path.length - left.path.length;
    }
    return compareCodeUnits(left.key, right.key);
  });

  for (const node of orderedNodes) {
    const fnName = zshFunctionName(node.path);
    const optionSpecs = formatZshOptionSpecs([...node.options, ...tree.globalOptions]);
    lines.push(`${fnName}() {`);
    if (node.children.length > 0) {
      renderZshGroupNode(node, optionSpecs, lines);
    } else {
      renderZshLeafNode(node, optionSpecs, lines);
    }
    lines.push("}");
    lines.push("");
  }

  lines.push(`if [ "\${funcstack[1]:-}" = "_capacities" ]; then`);
  lines.push('  _capacities "$@"');
  lines.push("else");
  lines.push(`  compdef _capacities ${CLI_NAME} 2>/dev/null || true`);
  lines.push("fi");
  lines.push("");

  return lines.join("\n");
}

function renderFishOptionLine(condition: string, option: CompletionOptionSpec): string {
  const parts = ["complete", "-c", CLI_NAME, "-n", `'${condition}'`];
  if (option.shortFlag !== undefined) {
    parts.push("-s", option.shortFlag.slice(1));
  }
  if (option.longFlag.startsWith("--")) {
    parts.push("-l", option.longFlag.slice(2));
  }
  if (option.values.length > 0) {
    parts.push("-x", "-a", `'${escapeFishSingleQuotes(option.values.join(" "))}'`);
  } else if (option.takesValue) {
    parts.push("-r");
  }
  parts.push("-d", `'${escapeFishSingleQuotes(option.description)}'`);
  return parts.join(" ");
}

function renderFishNode(
  node: CompletionNode,
  globalOptions: readonly CompletionOptionSpec[],
  lines: string[],
): void {
  const escapedKey = collapseWhitespace(node.key)
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("'", "\\'");
  const condition = `__capacities_path_is "${escapedKey}"`;
  for (const child of node.children) {
    lines.push(
      `complete -c ${CLI_NAME} -f -n '${condition}' -a '${escapeFishSingleQuotes(child.name)}' -d '${escapeFishSingleQuotes(child.summary)}'`,
    );
  }
  if (node.positionalValues.length > 0) {
    lines.push(
      `complete -c ${CLI_NAME} -f -n '${condition}' -a '${escapeFishSingleQuotes(node.positionalValues.join(" "))}'`,
    );
  }
  for (const option of [...node.options, ...globalOptions]) {
    lines.push(renderFishOptionLine(condition, option));
  }
}

function renderFishCompletion(tree: CompletionTree): string {
  const transitions = collectPathTransitions(tree);
  const lines: string[] = [
    `# Fish completion for ${CLI_NAME} (generated dynamically from registered commands)`,
    `complete -c ${CLI_NAME} -e`,
    "",
    "function __capacities_cmd_path",
    "  set -l tokens (commandline -opc)",
    "  set -e tokens[1]",
    `  set -l value_flags ${tree.valueFlags.join(" ")}`,
    '  set -l path ""',
    "  set -l skip_next 0",
    "  for token in $tokens",
    "    if test $skip_next -eq 1",
    "      set skip_next 0",
    "      continue",
    "    end",
    '    if test "$token" = "--"',
    "      break",
    "    end",
    "    if string match -q -- '*=*' \"$token\"",
    "      continue",
    "    end",
    "    if string match -q -- '-*' \"$token\"",
    '      if contains -- "$token" $value_flags',
    "        set skip_next 1",
    "      end",
    "      continue",
    "    end",
    '    switch "$path:$token"',
  ];

  for (const transition of transitions) {
    lines.push(
      `      case '${escapeFishSingleQuotes(`${transition.parentKey}:${transition.child}`)}'`,
    );
    lines.push('        if test -z "$path"');
    lines.push('          set path "$token"');
    lines.push("        else");
    lines.push('          set path "$path $token"');
    lines.push("        end");
  }

  lines.push("    end");
  lines.push("  end");
  lines.push('  echo "$path"');
  lines.push("end");
  lines.push("");
  lines.push("function __capacities_path_is --argument-names expected");
  lines.push("  set -l actual (__capacities_cmd_path)");
  lines.push('  test "$actual" = "$expected"');
  lines.push("end");
  lines.push("");

  for (const node of tree.nodes) {
    renderFishNode(node, tree.globalOptions, lines);
  }
  lines.push("");

  return lines.join("\n");
}

function renderPowerShellValueCases(valueCases: readonly OptionValueCase[], lines: string[]): void {
  if (valueCases.length === 0) {
    return;
  }
  lines.push("  $candidates = @()");
  lines.push("  if ($skipNext -and -not [string]::IsNullOrEmpty($pendingFlag)) {");
  lines.push("    $valueList = @()");
  lines.push('    switch ("$cmdPath`:$pendingFlag") {');
  const globalCases = valueCases.filter((item) => item.cmdKey === "*");
  const commandCases = valueCases.filter((item) => item.cmdKey !== "*");
  for (const item of commandCases) {
    lines.push(`      '${escapePowerShellSingleQuotes(`${item.cmdKey}:${item.flag}`)}' {`);
    lines.push(
      `        $valueList = @(${item.values.map((v) => `'${escapePowerShellSingleQuotes(v)}'`).join(", ")})`,
    );
    lines.push("      }");
  }
  lines.push("    }");
  if (globalCases.length > 0) {
    lines.push("    if ($valueList.Count -eq 0) {");
    lines.push("      switch ($pendingFlag) {");
    for (const item of globalCases) {
      lines.push(`        '${escapePowerShellSingleQuotes(item.flag)}' {`);
      lines.push(
        `          $valueList = @(${item.values.map((v) => `'${escapePowerShellSingleQuotes(v)}'`).join(", ")})`,
      );
      lines.push("        }");
    }
    lines.push("      }");
    lines.push("    }");
  }
  lines.push("    foreach ($val in $valueList) {");
  lines.push("      if ($val.StartsWith($wordToComplete)) {");
  lines.push(
    "        $candidates += [System.Management.Automation.CompletionResult]::new($val, $val, 'ParameterValue', $val)",
  );
  lines.push("      }");
  lines.push("    }");
  lines.push("    return $candidates");
  lines.push("  }");
  lines.push("");
}

function renderPowerShellNodePositionalEntries(
  node: CompletionNode,
  allOptions: readonly CompletionOptionSpec[],
  lines: string[],
): void {
  if (node.children.length > 0) {
    for (const child of node.children) {
      lines.push(
        `        $entries += @{ Text = '${escapePowerShellSingleQuotes(child.name)}'; Tip = '${escapePowerShellSingleQuotes(child.summary)}'; Type = 'Command' }`,
      );
    }
    return;
  }
  if (node.positionalValues.length > 0) {
    for (const val of node.positionalValues) {
      lines.push(
        `        $entries += @{ Text = '${escapePowerShellSingleQuotes(val)}'; Tip = '${escapePowerShellSingleQuotes(val)}'; Type = 'ParameterValue' }`,
      );
    }
    return;
  }
  for (const option of allOptions) {
    lines.push(
      `        $entries += @{ Text = '${escapePowerShellSingleQuotes(option.longFlag)}'; Tip = '${escapePowerShellSingleQuotes(option.description)}'; Type = 'ParameterName' }`,
    );
  }
}

function renderPowerShellNode(
  node: CompletionNode,
  globalOptions: readonly CompletionOptionSpec[],
  lines: string[],
): void {
  const allOptions = [...node.options, ...globalOptions];
  lines.push(`    '${escapePowerShellSingleQuotes(node.key)}' {`);
  lines.push("      if ($wordToComplete.StartsWith('-')) {");
  for (const option of allOptions) {
    lines.push(
      `        $entries += @{ Text = '${escapePowerShellSingleQuotes(option.longFlag)}'; Tip = '${escapePowerShellSingleQuotes(option.description)}'; Type = 'ParameterName' }`,
    );
    if (option.shortFlag !== undefined) {
      lines.push(
        `        $entries += @{ Text = '${escapePowerShellSingleQuotes(option.shortFlag)}'; Tip = '${escapePowerShellSingleQuotes(option.description)}'; Type = 'ParameterName' }`,
      );
    }
  }
  lines.push("      } else {");
  renderPowerShellNodePositionalEntries(node, allOptions, lines);
  lines.push("      }");
  lines.push("    }");
}

function renderPowerShellCompletion(tree: CompletionTree): string {
  const transitions = collectPathTransitions(tree);
  const valueCases = collectOptionValueCases(tree);

  const lines: string[] = [
    `# PowerShell completion for ${CLI_NAME} (generated dynamically from registered commands)`,
    `Register-ArgumentCompleter -Native -CommandName '${CLI_NAME}' -ScriptBlock {`,
    "  param($wordToComplete, $commandAst, $cursorPosition)",
    "",
    `  $valueFlags = @(${tree.valueFlags.map((flag) => `'${escapePowerShellSingleQuotes(flag)}'`).join(", ")})`,
    "  $elements = @($commandAst.CommandElements | ForEach-Object { $_.ToString() })",
    "  if ([string]::IsNullOrEmpty($wordToComplete)) {",
    "    $limit = $elements.Count",
    "  } else {",
    "    $limit = $elements.Count - 1",
    "  }",
    "",
    "  $cmdPath = ''",
    "  $skipNext = $false",
    "  $pendingFlag = ''",
    "  for ($i = 1; $i -lt $limit; $i++) {",
    "    $token = $elements[$i]",
    "    if ($skipNext) {",
    "      $skipNext = $false",
    "      $pendingFlag = ''",
    "      continue",
    "    }",
    "    if ($token -eq '--') {",
    "      break",
    "    }",
    "    if ($token -like '*=*') {",
    "      continue",
    "    }",
    "    if ($token.StartsWith('-')) {",
    "      if ($valueFlags -contains $token) {",
    "        $skipNext = $true",
    "        $pendingFlag = $token",
    "      }",
    "      continue",
    "    }",
    '    switch ("$cmdPath`:$token") {',
  ];

  for (const transition of transitions) {
    lines.push(
      `      '${escapePowerShellSingleQuotes(`${transition.parentKey}:${transition.child}`)}' {`,
    );
    lines.push("        if ([string]::IsNullOrEmpty($cmdPath)) {");
    lines.push("          $cmdPath = $token");
    lines.push("        } else {");
    lines.push('          $cmdPath = "$cmdPath $token"');
    lines.push("        }");
    lines.push("      }");
  }

  lines.push("    }");
  lines.push("  }");
  lines.push("");

  renderPowerShellValueCases(valueCases, lines);

  lines.push("  $entries = @()");
  lines.push("  switch ($cmdPath) {");
  for (const node of tree.nodes) {
    renderPowerShellNode(node, tree.globalOptions, lines);
  }
  lines.push("  }");
  lines.push("");
  lines.push("  foreach ($entry in $entries) {");
  lines.push("    if ($entry.Text.StartsWith($wordToComplete)) {");
  lines.push(
    "      [System.Management.Automation.CompletionResult]::new($entry.Text, $entry.Text, $entry.Type, $entry.Tip)",
  );
  lines.push("    }");
  lines.push("  }");
  lines.push("}");
  lines.push("");

  return lines.join("\n");
}
