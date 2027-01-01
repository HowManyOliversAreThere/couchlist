import { expect, it } from "vitest";
import { DEFAULT_VIEW, filterItems, positionAt, serviceOptions, sortItems } from "../src/app/view";
import type { Item, Kind } from "../src/shared/types";

const make = (name: string, kind: Kind, runtime: number | null, services: string[] = [], more: Partial<Item> = {}): Item => ({
  id: name, kind, name, note: null, position: 0, addedBy: null, addedAt: 0, watchedAt: null,
  title: { kind, tmdbId: 1, name, year: 2000, overview: "", posterPath: null, runtime, rating: 5, services: services.map((s, id) => ({ id, name: s, free: false })) },
  ...more,
});
const names = (items: Item[]) => items.map((i) => i.name);
const items = [
  make("The Zebra", "tv", 32, ["Netflix Standard with Ads"], { addedAt: 1, position: 3 }),
  make("Apple", "tv", 33, ["Disney Plus", "Netflix"], { addedAt: 3, position: 1 }),
  make("Mango", "tv", 60, ["Stan"], { addedAt: 2, position: 2 }),
  make("Blank", "tv", null, [], { addedAt: 4, position: 4 }),
];

it("filters by any chosen service, treating ad-supported plans as the same one", () => {
  const view = { ...DEFAULT_VIEW, onServices: true };
  expect(names(filterItems(items, view, ["Netflix"]))).toEqual(["The Zebra", "Apple"]);
  expect(names(filterItems(items, view, ["Disney+", "Stan"]))).toEqual(["Apple", "Mango"]);
  expect(filterItems(items, view, [])).toHaveLength(4);
  expect(filterItems(items, DEFAULT_VIEW, ["Netflix"])).toHaveLength(4);
});

it("filters shows by episode length at the edges, without touching movies", () => {
  const view = (...tv: string[]) => ({ ...DEFAULT_VIEW, lengths: { movie: [], tv } });
  expect(names(filterItems(items, view("tv-30"), []))).toEqual(["The Zebra"]);
  expect(names(filterItems(items, view("tv-45", "tv-60+"), []))).toEqual(["Apple", "Mango"]);
  expect(names(filterItems(items, view("unknown"), []))).toEqual(["Blank"]);
  expect(filterItems([make("Film", "movie", 100)], view("tv-30"), [])).toHaveLength(1);
});

it("sorts each way, ignoring articles and keeping unknowns last", () => {
  const by = (sort: Parameters<typeof sortItems>[1]["sort"], reverse = false) => names(sortItems(items, { sort, reverse }));
  expect(by("title")).toEqual(["Apple", "Blank", "Mango", "The Zebra"]);
  expect(by("length")).toEqual(["The Zebra", "Apple", "Mango", "Blank"]);
  expect(by("length", true)).toEqual(["Mango", "Apple", "The Zebra", "Blank"]);
  expect(by("added")).toEqual(["Blank", "Apple", "Mango", "The Zebra"]);
  expect(by("custom")).toEqual(["Apple", "Mango", "The Zebra", "Blank"]);
});

it("finds the position for a move to any place", () => {
  const ordered = sortItems(items, { sort: "custom", reverse: false });
  for (let from = 0; from < 4; from++) {
    for (let to = 0; to < 4; to++) {
      const moved = ordered.map((i, n) => (n === from ? { ...i, position: positionAt(ordered, from, to) } : i));
      const expected = names(ordered);
      expected.splice(to, 0, ...expected.splice(from, 1));
      expect(names(sortItems(moved, { sort: "custom", reverse: false }))).toEqual(expected);
    }
  }
});

it("offers services by how many titles they carry", () => {
  expect(serviceOptions(items, ["Binge"])).toEqual([
    { name: "Netflix", count: 2 }, { name: "Disney+", count: 1 }, { name: "Stan", count: 1 }, { name: "Binge", count: 0 },
  ]);
});
