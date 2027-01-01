import type { Item, Kind } from "../shared/types";
import { normalise, serviceNames } from "./match";

// How a list is shown. Saved on each phone, apart from the services and custom order, which the list shares.

export const SORTS = {
  custom: "Our order",
  added: "Recently added",
  title: "Title",
  length: "Length",
  rating: "Rating",
  year: "Year",
} as const;
export type Sort = keyof typeof SORTS;

export type LengthBand = { id: string; label: string; fits: (minutes: number | null) => boolean };
const between = (from: number, to: number) => (m: number | null) => m !== null && m >= from && m < to;
const unknown: LengthBand = { id: "unknown", label: "Unknown", fits: (m) => m === null };
export const LENGTHS: Record<Kind, LengthBand[]> = {
  tv: [
    // "Half-hour" shows often average a minute or two over.
    { id: "tv-30", label: "Up to 32 min", fits: between(0, 33) },
    { id: "tv-45", label: "33–44 min", fits: between(33, 45) },
    { id: "tv-60", label: "45–59 min", fits: between(45, 60) },
    { id: "tv-60+", label: "60 min or more", fits: between(60, Infinity) },
    unknown,
  ],
  movie: [
    { id: "m-90", label: "Under 1h 30m", fits: between(0, 90) },
    { id: "m-120", label: "1h 30m to 2h", fits: between(90, 120) },
    { id: "m-120+", label: "2h or more", fits: between(120, Infinity) },
    unknown,
  ],
};

export type View = { sort: Sort; reverse: boolean; onServices: boolean; lengths: Record<Kind, string[]> };
export const DEFAULT_VIEW: View = { sort: "custom", reverse: false, onServices: false, lengths: { movie: [], tv: [] } };

const runtimeOf = (item: Item) => item.title?.runtime ?? null;

export function filterItems(items: Item[], view: View, services: string[]): Item[] {
  return items.filter((item) => {
    if (view.onServices && services.length) {
      const on = item.title ? serviceNames(item.title.services) : [];
      if (!on.some((name) => services.includes(name))) return false;
    }
    const chosen = view.lengths[item.kind];
    return !chosen.length || LENGTHS[item.kind].some((band) => chosen.includes(band.id) && band.fits(runtimeOf(item)));
  });
}

/** Natural direction first: A to Z, shortest, best rated, newest. Unknown values always go last. */
export function sortItems(items: Item[], { sort, reverse }: Pick<View, "sort" | "reverse">): Item[] {
  if (sort === "custom") return [...items].sort((a, b) => a.position - b.position || b.addedAt - a.addedAt);
  const flip = reverse ? -1 : 1;
  const names = (a: Item, b: Item) => normalise(a.name).localeCompare(normalise(b.name), undefined, { numeric: true });
  if (sort === "title") return [...items].sort((a, b) => flip * names(a, b));
  const value = (i: Item): number | null => {
    if (sort === "length") return runtimeOf(i);
    const v = sort === "added" ? i.addedAt : i.title?.[sort];
    return v == null ? null : -v;
  };
  return [...items].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return x === y ? names(a, b) : x === null ? 1 : -1;
    return flip * (x - y) || names(a, b);
  });
}

/** The position that puts an item at `to` in `shown`, which must be in custom order. */
export function positionAt(shown: Item[], from: number, to: number): number {
  const rest = shown.filter((_, i) => i !== from);
  const before = rest[to - 1]?.position;
  const after = rest[to]?.position;
  if (before === undefined) return (after ?? 0) - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}

/** Services to offer: everything these items are on, most useful first, plus any already chosen. */
export function serviceOptions(items: Item[], chosen: string[]): { name: string; count: number }[] {
  const counts = new Map(chosen.map((name) => [name, 0]));
  for (const item of items) {
    for (const name of item.title ? serviceNames(item.title.services) : []) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
