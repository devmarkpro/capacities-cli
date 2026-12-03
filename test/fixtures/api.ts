import {
  getObjectResponseSchema,
  getSpaceResponseSchema,
  getSpaceStructuresResponseSchema,
  initMediaUploadResponseSchema,
  listObjectsResponseSchema,
  objectMarkdownResponseSchema,
  searchObjectsResponseSchema,
  uploadMediaPartResponseSchema,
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

/** Documented example fixture for POST /objects/search. */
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

/** Documented example fixture for paginated GET /objects/{structure,tag,collection,time}. */
export const OBJECT_LIST_FIXTURE: z.output<typeof listObjectsResponseSchema> = {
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
  nextCursor: "a793dc41-a1c1-4f38-836e-6527e5a8c016",
  hasMore: true,
};

/** Documented example fixture for GET /object. */
export const OBJECT_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc",
  structureId: "9b4f9030-9f5c-4140-8b2f-7102c88e734e",
  collections: ["1c7d4160-b2cc-4f88-90b5-58281c74d92b"],
  properties: {
    title: { type: "title", title: { value: "Designing Data-Intensive Applications" } },
    author: { type: "text", text: { value: "Martin Kleppmann" } },
    rating: { type: "number", number: { value: 5 } },
    status: {
      type: "label",
      label: [{ id: "reading", name: "Reading", color: "blue" }],
    },
  },
  blocks: {
    notes: [
      {
        id: "0742d198-776c-4329-8524-9f320908d425",
        type: "TextBlock",
        tokens: [{ type: "TextToken", text: "Chapter 1 summary", style: {} }],
        blocks: [],
        hierarchy: { key: "Base", val: 0 },
      },
    ],
  },
};

/** Documented example fixture for POST /object. */
export const CREATED_OBJECT_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: "2b460909-3c4b-443e-91eb-315c1baf419c",
  structureId: "RootPage",
  collections: ["f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01"],
  properties: {
    title: { type: "title", title: { value: "New Page" } },
  },
};

/** Documented example fixture for PATCH /object. */
export const UPDATED_OBJECT_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: "7d2e7f8a-4c3b-4e1d-9f0a-123456789abc",
  structureId: "9b4f9030-9f5c-4140-8b2f-7102c88e734e",
  collections: ["1c7d4160-b2cc-4f88-90b5-58281c74d92b"],
  properties: {
    title: { type: "title", title: { value: "Updated Title" } },
    author: { type: "text", text: { value: "Martin Kleppmann" } },
  },
};

/** Documented example fixture for POST /object/url. */
export const URL_OBJECT_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: "4e94a842-d06d-4b20-95b4-5c38b0ef35aa",
  structureId: "MediaWebResource",
  collections: [],
  properties: {
    title: { type: "title", title: { value: "Example article" } },
    description: { type: "text", text: { value: "A short summary" } },
    media_URLReference: { type: "url", url: { value: "https://example.com/article" } },
  },
};

/** Documented example fixture for GET /object/markdown. */
export const OBJECT_MARKDOWN_FIXTURE: z.output<typeof objectMarkdownResponseSchema> = {
  id: OBJECT_FIXTURE.id,
  structureId: OBJECT_FIXTURE.structureId,
  markdown:
    "---\ntitle: Designing Data-Intensive Applications\n---\n\n# Designing Data-Intensive Applications\n\nChapter 1 summary\n",
};

/** Documented example fixture for POST /object/markdown. */
export const CREATED_OBJECT_MARKDOWN_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: "6d7f4b21-1f8e-4c42-9c31-92a14f6c8021",
  structureId: "RootPage",
  collections: [],
  properties: {
    title: { type: "title", title: { value: "Markdown Note" } },
  },
};

/** Documented example fixture for PATCH /object/markdown. */
export const UPDATED_OBJECT_MARKDOWN_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: OBJECT_FIXTURE.id,
  structureId: OBJECT_FIXTURE.structureId,
  collections: OBJECT_FIXTURE.collections,
  properties: {
    title: { type: "title", title: { value: "Designing Data-Intensive Applications" } },
    description: { type: "text", text: { value: "Updated from frontmatter" } },
  },
};

/** Documented example fixture for POST /blocks/append. */
export const APPENDED_BLOCKS_OBJECT_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: OBJECT_FIXTURE.id,
  structureId: OBJECT_FIXTURE.structureId,
  collections: OBJECT_FIXTURE.collections,
  properties: OBJECT_FIXTURE.properties,
  blocks: {
    notes: [
      {
        id: "0742d198-776c-4329-8524-9f320908d425",
        type: "TextBlock",
        tokens: [{ type: "TextToken", text: "Chapter 1 summary", style: {} }],
        blocks: [],
        hierarchy: { key: "Base", val: 0 },
      },
      {
        id: "3e8a1b54-5c42-4d79-b716-2f5a91c8e402",
        type: "TextBlock",
        tokens: [{ type: "TextToken", text: "Appended paragraph", style: {} }],
        blocks: [],
        hierarchy: { key: "Base", val: 0 },
      },
    ],
  },
};

/** Documented example fixture for PATCH /blocks/block. */
export const UPDATED_BLOCK_OBJECT_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: OBJECT_FIXTURE.id,
  structureId: OBJECT_FIXTURE.structureId,
  collections: OBJECT_FIXTURE.collections,
  properties: OBJECT_FIXTURE.properties,
  blocks: {
    notes: [
      {
        id: "0742d198-776c-4329-8524-9f320908d425",
        type: "TextBlock",
        tokens: [{ type: "TextToken", text: "Updated block text", style: {} }],
        blocks: [],
        hierarchy: { key: "Base", val: 0 },
      },
    ],
  },
};

/** Documented example fixture for DELETE /block. */
export const DELETED_BLOCK_OBJECT_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: OBJECT_FIXTURE.id,
  structureId: OBJECT_FIXTURE.structureId,
  collections: OBJECT_FIXTURE.collections,
  properties: OBJECT_FIXTURE.properties,
  blocks: {
    notes: [],
  },
};

/** Documented example fixture for POST /object/media/upload. */
export const MEDIA_UPLOAD_INIT_FIXTURE: z.output<typeof initMediaUploadResponseSchema> = {
  id: "9f52b18c-6e24-4a51-9b30-2c4d6f8e1a05",
  status: "pending",
  fileName: "diagram.png",
  fileType: "image/png",
  fileSize: 7340032,
  partSize: 5242880,
  partCount: 2,
  expiresAt: "2026-07-08T08:30:00.000Z",
};

/** Documented example fixture for PUT /object/media/upload/part. */
export const MEDIA_UPLOAD_PART_FIXTURE: z.output<typeof uploadMediaPartResponseSchema> = {
  number: 1,
  size: 5242880,
};

/** Documented example fixture for POST /object/media/upload/complete. */
export const MEDIA_OBJECT_FIXTURE: z.output<typeof getObjectResponseSchema> = {
  id: MEDIA_UPLOAD_INIT_FIXTURE.id,
  structureId: "MediaImage",
  collections: [],
  properties: {
    title: { type: "title", title: { value: "Architecture diagram" } },
    media_MIMEType: { type: "text", text: { value: "image/png" } },
    media_fileSize: { type: "number", number: { value: 7340032 } },
  },
  files: [
    {
      url: "https://example.com/signed-download-url",
      fileType: "image/png",
      expirationDate: "2026-07-08T20:30:00.000Z",
    },
  ],
};

// Sanity check at module load time so fixtures never drift from the SDK schemas.
getSpaceResponseSchema.parse(SPACE_FIXTURE);
getSpaceStructuresResponseSchema.parse(SPACE_STRUCTURES_FIXTURE);
getObjectResponseSchema.parse(OBJECT_FIXTURE);
getObjectResponseSchema.parse(CREATED_OBJECT_FIXTURE);
getObjectResponseSchema.parse(UPDATED_OBJECT_FIXTURE);
getObjectResponseSchema.parse(URL_OBJECT_FIXTURE);
objectMarkdownResponseSchema.parse(OBJECT_MARKDOWN_FIXTURE);
getObjectResponseSchema.parse(CREATED_OBJECT_MARKDOWN_FIXTURE);
getObjectResponseSchema.parse(UPDATED_OBJECT_MARKDOWN_FIXTURE);
getObjectResponseSchema.parse(APPENDED_BLOCKS_OBJECT_FIXTURE);
getObjectResponseSchema.parse(UPDATED_BLOCK_OBJECT_FIXTURE);
getObjectResponseSchema.parse(DELETED_BLOCK_OBJECT_FIXTURE);
initMediaUploadResponseSchema.parse(MEDIA_UPLOAD_INIT_FIXTURE);
uploadMediaPartResponseSchema.parse(MEDIA_UPLOAD_PART_FIXTURE);
getObjectResponseSchema.parse(MEDIA_OBJECT_FIXTURE);
searchObjectsResponseSchema.parse(OBJECT_SEARCH_FIXTURE);
listObjectsResponseSchema.parse(OBJECT_LIST_FIXTURE);
