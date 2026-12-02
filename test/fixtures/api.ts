import { getSpaceResponseSchema, getSpaceStructuresResponseSchema } from "@capacities/api";
import type { z } from "zod";

/** Documented example fixture for GET /space. */
export const SPACE_FIXTURE: z.output<typeof getSpaceResponseSchema> = {
  id: "ac7abb59-b1fd-4102-b549-78e5443610ac",
  title: "Personal Knowledge",
  icon: {
    type: "emoji",
    val: "🧠",
  },
};

/** Documented example fixture for GET /space/structures. */
export const SPACE_STRUCTURES_FIXTURE: z.output<typeof getSpaceStructuresResponseSchema> = {
  structures: [
    {
      id: "RootPage",
      title: "Page",
      pluralName: "Pages",
      labelColor: "blue",
      propertyDefinitions: [
        { id: "title", name: "Title", type: "title", writable: true },
        { id: "tags", name: "Tags", type: "entity", writable: true, multiple: true },
        { id: "createdAt", name: "Created At", type: "createdAt", writable: false },
      ],
      collections: [
        { id: "f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01", title: "Inbox" },
        { id: "c7f2f2b1-25b8-42c2-b2f7-69c92b0df312", title: "Pinned" },
      ],
    },
    {
      id: "9b4f9030-9f5c-4140-8b2f-7102c88e734e",
      title: "Book",
      pluralName: "Books",
      labelColor: "amber",
      propertyDefinitions: [
        { id: "title", name: "Title", type: "title", writable: true },
        { id: "author", name: "Author", type: "text", writable: true },
        {
          id: "status",
          name: "Status",
          type: "label",
          writable: true,
          labelSet: [
            { id: "reading", name: "Reading", color: "blue" },
            { id: "done", name: "Done", color: "green" },
          ],
        },
        { id: "rating", name: "Rating", type: "number", writable: true },
      ],
      collections: [{ id: "1c7d4160-b2cc-4f88-90b5-58281c74d92b", title: "2026 Reading List" }],
    },
  ],
};

// Sanity check at module load time so fixtures never drift from the SDK schemas.
getSpaceResponseSchema.parse(SPACE_FIXTURE);
getSpaceStructuresResponseSchema.parse(SPACE_STRUCTURES_FIXTURE);
