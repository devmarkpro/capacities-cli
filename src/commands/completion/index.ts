import { z } from "zod";
import { type AnyCommandDefinition, defineCommand } from "../../cli/command";
import { COMPLETION_SHELLS, generateCompletionScript } from "./generator";

const completionShellSchema = z.enum(COMPLETION_SHELLS);

const completionInputSchema = z.object({
  shell: completionShellSchema,
});

const completionOutputSchema = z.object({
  shell: completionShellSchema,
  script: z.string(),
});

export const completionCommand = defineCommand({
  path: ["completion"],
  summary: "Generate shell completion scripts for bash, zsh, fish or PowerShell.",
  description:
    "Use this command to generate dynamic shell tab-completion scripts from all registered commands, groups, options and enum values. Works offline with no token or network access. Writes the raw script to standard output by default, or JSON with --json.",
  defaultResultMode: "text",
  effect: "read",
  idempotent: true,
  arguments: [
    {
      syntax: "<shell>",
      name: "shell",
      description: "Target shell: bash, zsh, fish, or powershell.",
      required: true,
    },
  ],
  examples: [
    {
      command: 'eval "$(capacities completion bash)"',
      description: "Enable bash completions in the current shell session.",
    },
    {
      command: 'eval "$(capacities completion zsh)"',
      description: "Enable zsh completions in the current shell session.",
    },
    {
      command: "capacities completion fish > ~/.config/fish/completions/capacities.fish",
      description: "Install fish completions.",
    },
    {
      command: "capacities completion powershell | Out-String | Invoke-Expression",
      description: "Enable PowerShell completions in the current session.",
    },
    {
      command: "capacities completion bash --json",
      description: "Return the generated completion script inside a JSON envelope.",
    },
  ],
  input: completionInputSchema,
  output: completionOutputSchema,
  renderText(data) {
    return data.script;
  },
  async run(input, context) {
    return {
      shell: input.shell,
      script: generateCompletionScript(input.shell, {
        commands: context.commands,
        groupSummaries: context.groupSummaries,
      }),
    };
  },
});

export const COMPLETION_COMMANDS: readonly AnyCommandDefinition[] = [completionCommand];
