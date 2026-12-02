import { listObjectsResponseSchema } from "@capacities/api";
import type { z } from "zod";
import { OBJECT_LIST_FIXTURE } from "./api";

export const CURSOR_PAGE_2 = "a793dc41-a1c1-4f38-836e-6527e5a8c016";
export const CURSOR_PAGE_3 = "b84f19d2-2b34-4a91-9e12-7418c5a8d099";

export const OBJECT_LIST_PAGES_FIXTURE: readonly z.output<typeof listObjectsResponseSchema>[] = [
  OBJECT_LIST_FIXTURE,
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

for (const page of OBJECT_LIST_PAGES_FIXTURE) {
  listObjectsResponseSchema.parse(page);
}
