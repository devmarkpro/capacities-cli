import type { AnyCommandDefinition } from "../cli/command";
import type { GroupMetadata } from "../cli/manifest";
import { AUTH_COMMANDS } from "./auth";
import { COMPLETION_COMMANDS } from "./completion";
import { DOCTOR_COMMANDS } from "./doctor";
import { OBJECT_COMMANDS } from "./object";
import { OBJECTS_COMMANDS } from "./objects";
import { SCHEMA_COMMANDS } from "./schema";
import { SPACE_COMMANDS } from "./space";
import { VERSION_COMMANDS } from "./version";

export const GROUP_SUMMARIES: Readonly<Record<string, GroupMetadata>> = {
  auth: { summary: "Store, inspect and remove the Capacities API token." },
  object: { summary: "Read, create, update, delete and capture Capacities objects." },
  "object markdown": { summary: "Export, create, and update Capacities objects using Markdown." },
  objects: { summary: "Search objects and list object summaries in the active space." },
  space: { summary: "Read information about the space bound to the API token." },
};

export const COMMANDS: readonly AnyCommandDefinition[] = [
  ...AUTH_COMMANDS,
  ...COMPLETION_COMMANDS,
  ...DOCTOR_COMMANDS,
  ...OBJECT_COMMANDS,
  ...OBJECTS_COMMANDS,
  ...SPACE_COMMANDS,
  ...SCHEMA_COMMANDS,
  ...VERSION_COMMANDS,
];
