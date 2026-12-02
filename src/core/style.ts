/** Minimal ANSI styling for `--pretty` output. Every function is the identity when color is off. */
export interface Style {
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  yellow(text: string): string;
  cyan(text: string): string;
}

const wrap = (open: number, close: number) => (text: string) =>
  `\u001b[${open}m${text}\u001b[${close}m`;

const identity = (text: string) => text;

export function createStyle(color: boolean): Style {
  if (!color) {
    return { bold: identity, dim: identity, red: identity, yellow: identity, cyan: identity };
  }
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    yellow: wrap(33, 39),
    cyan: wrap(36, 39),
  };
}

export interface TableColumn<Row> {
  readonly header: string;
  readonly value: (row: Row) => string;
}

/** Formats rows as a left-aligned table with a header row. */
export function formatTable<Row>(
  rows: readonly Row[],
  columns: readonly TableColumn<Row>[],
  style: Style,
): string {
  const cells = rows.map((row) => columns.map((column) => column.value(row)));
  const widths = columns.map((column, index) =>
    Math.max(column.header.length, ...cells.map((row) => row[index]?.length ?? 0)),
  );
  const formatRow = (values: readonly string[]) =>
    values
      .map((value, index) => value.padEnd(widths[index] ?? 0))
      .join("  ")
      .trimEnd();

  const header = style.bold(formatRow(columns.map((column) => column.header)));
  return [header, ...cells.map(formatRow)].join("\n");
}

/** Formats label/value pairs with aligned values. */
export function formatFields(
  fields: ReadonlyArray<readonly [string, string]>,
  style: Style,
): string {
  const width = Math.max(...fields.map(([label]) => label.length));
  return fields.map(([label, value]) => `${style.dim(label.padEnd(width))}  ${value}`).join("\n");
}
