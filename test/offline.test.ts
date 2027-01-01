import { expect, it } from "vitest";
import { applyEdits } from "../src/app/offline";
import type { Item } from "../src/shared/types";

const item = (id: string, watchedAt: number | null = null): Item => ({
  id, watchedAt, kind: "movie", title: null, name: id, note: null, addedBy: null, addedAt: 1,
});
const edit = (itemId: string, change: { watched: boolean; at: number } | "remove") => ({ id: itemId, listId: "l", itemId, change });

it("lays waiting edits over the saved list", () => {
  const items = [item("a"), item("b", 5), item("c"), item("d")];
  const edits = [edit("a", { watched: true, at: 9 }), edit("b", { watched: false, at: 9 }), edit("c", "remove"), edit("gone", "remove")];
  expect(applyEdits(items, edits).map((i) => [i.id, i.watchedAt])).toEqual([["a", 9], ["b", null], ["d", null]]);
});
