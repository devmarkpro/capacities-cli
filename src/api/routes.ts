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

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface ApiRoute<ResponseSchema extends z.ZodType | undefined = z.ZodType | undefined> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly responseSchema: ResponseSchema;
}

export const API_ROUTES = {
  spaceGet: {
    method: "GET",
    path: "/space",
    responseSchema: getSpaceResponseSchema,
  },
  spaceStructures: {
    method: "GET",
    path: "/space/structures",
    responseSchema: getSpaceStructuresResponseSchema,
  },
  objectGet: {
    method: "GET",
    path: "/object",
    responseSchema: getObjectResponseSchema,
  },
  objectCreate: {
    method: "POST",
    path: "/object",
    responseSchema: getObjectResponseSchema,
  },
  objectUpdate: {
    method: "PATCH",
    path: "/object",
    responseSchema: getObjectResponseSchema,
  },
  objectDelete: {
    method: "DELETE",
    path: "/object",
    responseSchema: undefined,
  },
  objectCreateUrl: {
    method: "POST",
    path: "/object/url",
    responseSchema: getObjectResponseSchema,
  },
  mediaUploadInit: {
    method: "POST",
    path: "/object/media/upload",
    responseSchema: initMediaUploadResponseSchema,
  },
  mediaUploadPart: {
    method: "PUT",
    path: "/object/media/upload/part",
    responseSchema: uploadMediaPartResponseSchema,
  },
  mediaUploadComplete: {
    method: "POST",
    path: "/object/media/upload/complete",
    responseSchema: getObjectResponseSchema,
  },
  mediaUploadAbort: {
    method: "POST",
    path: "/object/media/upload/abort",
    responseSchema: undefined,
  },
  objectMarkdownGet: {
    method: "GET",
    path: "/object/markdown",
    responseSchema: objectMarkdownResponseSchema,
  },
  objectMarkdownCreate: {
    method: "POST",
    path: "/object/markdown",
    responseSchema: getObjectResponseSchema,
  },
  objectMarkdownUpdate: {
    method: "PATCH",
    path: "/object/markdown",
    responseSchema: getObjectResponseSchema,
  },
  objectsSearch: {
    method: "POST",
    path: "/objects/search",
    responseSchema: searchObjectsResponseSchema,
  },
  objectsByStructure: {
    method: "GET",
    path: "/objects/structure",
    responseSchema: listObjectsResponseSchema,
  },
  objectsByTag: {
    method: "GET",
    path: "/objects/tag",
    responseSchema: listObjectsResponseSchema,
  },
  objectsByCollection: {
    method: "GET",
    path: "/objects/collection",
    responseSchema: listObjectsResponseSchema,
  },
  objectsByTime: {
    method: "GET",
    path: "/objects/time",
    responseSchema: listObjectsResponseSchema,
  },
  blocksAppend: {
    method: "POST",
    path: "/blocks/append",
    responseSchema: getObjectResponseSchema,
  },
  blocksDailyNoteAppend: {
    method: "POST",
    path: "/blocks/daily-note/append",
    responseSchema: undefined,
  },
  blocksUpdate: {
    method: "PATCH",
    path: "/blocks/block",
    responseSchema: getObjectResponseSchema,
  },
  blocksDelete: {
    method: "DELETE",
    path: "/block",
    responseSchema: getObjectResponseSchema,
  },
} as const satisfies Record<string, ApiRoute>;

export type ApiRouteName = keyof typeof API_ROUTES;
