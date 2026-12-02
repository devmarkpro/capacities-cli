import {
  getObjectResponseSchema,
  getSpaceResponseSchema,
  getSpaceStructuresResponseSchema,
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
} as const satisfies Record<string, ApiRoute>;

export type ApiRouteName = keyof typeof API_ROUTES;
