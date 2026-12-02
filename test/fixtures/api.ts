import {
  getSpaceResponseSchema,
  getSpaceStructuresResponseSchema,
  listObjectsResponseSchema,
  searchObjectsResponseSchema,
} from "@capacities/api";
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

export const OBJECT_SEARCH_FIXTURE: z.output<typeof searchObjectsResponseSchema> = {
  results: [
    {
      id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc",
      structureId: "RootPage",
      title: "Project Alpha",
    },
    {
      id: "2c9d61e2-71a4-45c1-a0d5-3f7f4b211002",
      structureId: "9b4f9030-9f5c-4140-8b2f-7102c88e734e",
      title: "Architecture Handbook",
    },
  ],
};

export const CURSOR_PAGE_2 = "a793dc41-a1c1-4f38-836e-6527e5a8c016";
export const CURSOR_PAGE_3 = "b84f19d2-2b34-4a91-9e12-7418c5a8d099";

export const OBJECT_LIST_PAGES_FIXTURE: readonly z.output<typeof listObjectsResponseSchema>[] = [
  {
    results: [
      {
        id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc",
        structureId: "RootPage",
        title: "Project Alpha",
      },
      {
        id: "2c9d61e2-71a4-45c1-a0d5-3f7f4b211002",
        structureId: "RootPage",
        title: "Project Beta",
      },
    ],
    nextCursor: CURSOR_PAGE_2,
    hasMore: true,
  },
  {
    results: [
      {
        id: "3d8e72f3-82b5-46d2-b1e6-4a8a5c322003",
        structureId: "RootPage",
        title: "Project Gamma",
      },
    ],
    nextCursor: CURSOR_PAGE_3,
    hasMore: true,
  },
  {
    results: [
      {
        id: "4e9f83a4-93c6-47e3-82f7-5b9b6d433004",
        structureId: "RootPage",
        title: "Project Delta",
      },
    ],
    nextCursor: null,
    hasMore: false,
  },
];

// Sanity check at module load time so fixtures never drift from the SDK schemas.
getSpaceResponseSchema.parse(SPACE_FIXTURE);
getSpaceStructuresResponseSchema.parse(SPACE_STRUCTURES_FIXTURE);
searchObjectsResponseSchema.parse(OBJECT_SEARCH_FIXTURE);
for (const page of OBJECT_LIST_PAGES_FIXTURE) {
  listObjectsResponseSchema.parse(page);
}
