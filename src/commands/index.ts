import type { AnyCommandDefinition } from "../cli/command";
import type { GroupMetadata } from "../cli/manifest";
import { AUTH_COMMANDS } from "./auth";
import { BLOCKS_COMMANDS } from "./blocks";
import { COMPLETION_COMMANDS } from "./completion";
import { DOCTOR_COMMANDS } from "./doctor";
import { MEDIA_COMMANDS } from "./media";
import { OBJECT_COMMANDS } from "./object";
import { OBJECTS_COMMANDS } from "./objects";
import { SCHEMA_COMMANDS } from "./schema";
import { SPACE_COMMANDS } from "./space";
import { VERSION_COMMANDS } from "./version";

export const GROUP_SUMMARIES: Readonly<Record<string, GroupMetadata>> = {
  auth: { summary: "Store, inspect and remove the Capacities API token." },
  blocks: {
    summary:
      "Append blocks or Markdown to objects and daily notes, update blocks, and delete blocks.",
  },
  media: { summary: "Upload local media files and manage pending multipart uploads." },
  object: { summary: "Read, create, update, delete and capture Capacities objects." },
  "object markdown": { summary: "Export, create, and update Capacities objects using Markdown." },
  objects: { summary: "Search objects and list object summaries in the active space." },
  space: { summary: "Read information about the space bound to the API token." },
};

export const COMMANDS: readonly AnyCommandDefinition[] = [
  ...AUTH_COMMANDS,
  ...BLOCKS_COMMANDS,
  ...COMPLETION_COMMANDS,
  ...DOCTOR_COMMANDS,
  ...MEDIA_COMMANDS,
  ...OBJECT_COMMANDS,
  ...OBJECTS_COMMANDS,
  ...SPACE_COMMANDS,
  ...SCHEMA_COMMANDS,
  ...VERSION_COMMANDS,
];
