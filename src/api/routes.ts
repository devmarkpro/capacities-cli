import { getSpaceResponseSchema, getSpaceStructuresResponseSchema } from "@capacities/api";
import type { z } from "zod";

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface ApiRoute<ResponseSchema extends z.ZodType> {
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
} as const satisfies Record<string, ApiRoute<z.ZodType>>;

export type ApiRouteName = keyof typeof API_ROUTES;
