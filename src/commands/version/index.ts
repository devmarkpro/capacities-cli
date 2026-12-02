import { PUBLIC_API_VERSION } from "@capacities/api";
import { z } from "zod";
import { type AnyCommandDefinition, defineCommand } from "../../cli/command";
import { NON_AFFILIATION_NOTICE } from "../../cli/constants";
import { formatFields } from "../../core/style";
import { CLI_VERSION, SDK_VERSION } from "../../version";

const versionOutputSchema = z.object({
  version: z.string(),
  apiVersion: z.string(),
  sdkVersion: z.string(),
  runtime: z.string(),
  platform: z.string(),
});

export const versionCommand = defineCommand({
  path: ["version"],
  summary: "Print detailed CLI, API, SDK, runtime and platform version information.",
  description:
    "Use this command to inspect the CLI version, the Capacities API version it targets, the @capacities/api SDK version, the Bun runtime and the operating system platform. Works offline with no token.",
  effect: "read",
  idempotent: true,
  examples: [
    {
      command: "capacities version --json",
      description: "Print detailed version metadata as JSON.",
    },
    {
      command: "capacities version --pretty",
      description: "Print readable version details and the non-affiliation notice.",
    },
  ],
  input: z.object({}),
  output: versionOutputSchema,
  renderText(data, style) {
    const details = formatFields(
      [
        ["Version", data.version],
        ["API Version", data.apiVersion],
        ["SDK Version", data.sdkVersion],
        ["Runtime", data.runtime],
        ["Platform", data.platform],
      ],
      style,
    );
    return `${details}\n\n${style.dim(NON_AFFILIATION_NOTICE)}`;
  },
  async run() {
    return {
      version: CLI_VERSION,
      apiVersion: PUBLIC_API_VERSION,
      sdkVersion: SDK_VERSION,
      runtime: `bun ${Bun.version}`,
      platform: `${process.platform}-${process.arch}`,
    };
  },
});

export const VERSION_COMMANDS: readonly AnyCommandDefinition[] = [versionCommand];
