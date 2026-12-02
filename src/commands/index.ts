import type { AnyCommandDefinition } from "../cli/command";
import type { GroupMetadata } from "../cli/manifest";
import { AUTH_COMMANDS } from "./auth";
import { SCHEMA_COMMANDS } from "./schema";
import { SPACE_COMMANDS } from "./space";
import { VERSION_COMMANDS } from "./version";

export const GROUP_SUMMARIES: Readonly<Record<string, GroupMetadata>> = {
  auth: { summary: "Store, inspect and remove the Capacities API token." },
  space: { summary: "Read information about the space bound to the API token." },
};

export const COMMANDS: readonly AnyCommandDefinition[] = [
  ...AUTH_COMMANDS,
  ...SPACE_COMMANDS,
  ...SCHEMA_COMMANDS,
  ...VERSION_COMMANDS,
];
