export const CLI_NAME = "capacities";

export const NON_AFFILIATION_NOTICE =
  "Community project, not affiliated with, endorsed by, or maintained by Capacities.";

export const REPOSITORY_URL = "https://github.com/devmarkpro/capacities-cli";

export interface OptionMetadata {
  readonly flags: string;
  readonly name: string;
  readonly description: string;
  readonly type: "string" | "number" | "boolean";
  /** When true, repeating the option collects values into an array. */
  readonly repeatable?: boolean;
  readonly defaultValue?: string | number | boolean;
  readonly env?: string;
  /** Optional input/body field name when different from the Commander option name. */
  readonly field?: string;
}

export const GLOBAL_OPTIONS: readonly OptionMetadata[] = [
  {
    flags: "--output <mode>",
    name: "output",
    description: "Output format: json, ndjson, or text.",
    type: "string",
    defaultValue: "json",
  },
  {
    flags: "--json",
    name: "json",
    description: "Output JSON (alias for --output json).",
    type: "boolean",
  },
  {
    flags: "--pretty",
    name: "pretty",
    description: "Output human-readable text (alias for --output text).",
    type: "boolean",
  },
  {
    flags: "--fields <paths>",
    name: "fields",
    description: "Comma-separated dot paths to include in JSON output.",
    type: "string",
  },
  {
    flags: "--timeout <seconds>",
    name: "timeout",
    description: "API request timeout in seconds.",
    type: "number",
    defaultValue: 30,
  },
];

export const DRY_RUN_OPTION: OptionMetadata = {
  flags: "--dry-run",
  name: "dryRun",
  description: "Validate input and print the request without sending it.",
  type: "boolean",
  defaultValue: false,
};

export const YES_OPTION: OptionMetadata = {
  flags: "--yes",
  name: "yes",
  description: "Skip interactive confirmation for destructive actions.",
  type: "boolean",
  defaultValue: false,
};

export const DATA_OPTION: OptionMetadata = {
  flags: "--data <value>",
  name: "data",
  description: "Raw JSON request body: inline JSON, @<path> for a file, or - for standard input.",
  type: "string",
};
