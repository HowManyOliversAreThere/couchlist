import { expect, it } from "vitest";
import { applyEdits, type Change, mergeEdit } from "../src/app/offline";
import type { Item } from "../src/shared/types";

const item = (id: string, watchedAt: number | null = null): Item => ({
  id, watchedAt, kind: "movie", title: null, name: id, note: null, position: 0, addedBy: null, addedAt: 1,
});
const edit = (itemId: string, change: Change | "remove") => ({ id: itemId, listId: "l", itemId, change });

it("lays waiting edits over the saved list", () => {
  const items = [item("a"), item("b", 5), item("c"), item("d")];
  const edits = [edit("a", { watchedAt: 9 }), edit("b", { watchedAt: null, note: " hi " }), edit("c", "remove"), edit("gone", "remove")];
  expect(applyEdits(items, edits).map((i) => [i.id, i.watchedAt, i.note])).toEqual([
    ["a", 9, null],
    ["b", null, "hi"],
    ["d", null, null],
  ]);
});

it("combines edits to the same item, and removal wins", () => {
  const noted = mergeEdit([edit("a", { watchedAt: 9 })], edit("a", { note: "x" }));
  expect(noted.map((e) => e.change)).toEqual([{ watchedAt: 9, note: "x" }]);
  expect(mergeEdit(noted, edit("a", "remove")).map((e) => e.change)).toEqual(["remove"]);
});
