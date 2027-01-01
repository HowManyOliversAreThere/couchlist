import type { Item } from "../shared/types";

// Everything here lives in localStorage so the lists open instantly and work offline.
// Edits go into an outbox first and are applied on top of the last copy from the server.

export type Change = { watchedAt?: number | null; note?: string; position?: number };
export type Edit = { id: string; listId: string; itemId: string; change: Change | "remove" };

const CACHE = "cache:";
const OUTBOX = "outbox";
const USER = "user";

const memory = new Map<string, unknown>();
const listeners = new Set<() => void>();

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function read<T>(key: string): T | undefined {
  if (!memory.has(key)) {
    try {
      const stored = localStorage.getItem(key);
      memory.set(key, stored === null ? undefined : JSON.parse(stored));
    } catch {
      memory.set(key, undefined);
    }
  }
  return memory.get(key) as T | undefined;
}

function write(key: string, value: unknown) {
  memory.set(key, value);
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or blocked. This visit still works; it just won't be there offline.
  }
  for (const listener of listeners) listener();
}

// Another tab changed something: forget our copy and read it again.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key) memory.delete(e.key);
    else memory.clear();
    for (const listener of listeners) listener();
  });
}

export const readCache = <T>(path: string) => read<T>(CACHE + path);
export const writeCache = (path: string, value: unknown) => write(CACHE + path, value);

/** Settings that stay on this phone. */
export const readSetting = <T>(name: string) => read<T>(`setting:${name}`);
export const writeSetting = (name: string, value: unknown) => write(`setting:${name}`, value);

const NO_EDITS: Edit[] = [];
export const readEdits = () => read<Edit[]>(OUTBOX) ?? NO_EDITS;

/** Adds an edit to the queue, combining it with any earlier one for the same item. */
export function mergeEdit(edits: Edit[], edit: Edit): Edit[] {
  const earlier = edits.find((e) => e.itemId === edit.itemId)?.change;
  const change = edit.change === "remove" || earlier === "remove" ? "remove" : { ...earlier, ...edit.change };
  return [...edits.filter((e) => e.itemId !== edit.itemId), { ...edit, change }];
}

export function queueEdit(edit: Omit<Edit, "id">) {
  write(OUTBOX, mergeEdit(readEdits(), { ...edit, id: crypto.randomUUID() }));
}

export function applyEdits(items: Item[], edits: Edit[]): Item[] {
  const byItem = new Map(edits.map((e) => [e.itemId, e.change]));
  return items.flatMap((item) => {
    const change = byItem.get(item.id);
    if (!change) return [item];
    if (change === "remove") return [];
    return [
      {
        ...item,
        watchedAt: change.watchedAt === undefined ? item.watchedAt : change.watchedAt,
        note: change.note === undefined ? item.note : change.note.trim() || null,
        position: change.position ?? item.position,
      },
    ];
  });
}

export const itemsPath = (listId: string) => `/lists/${listId}/items`;

let settled = 0;
/** Goes up each time an edit reaches the server, so a list fetched before then can be recognised as stale. */
export const settledCount = () => settled;

/** Removes a finished edit, first folding it into the cached list so nothing flickers back. */
export function settleEdit(edit: Edit) {
  settled++;
  const cached = readCache<Item[]>(itemsPath(edit.listId));
  if (cached) writeCache(itemsPath(edit.listId), applyEdits(cached, [edit]));
  write(OUTBOX, readEdits().filter((e) => e.id !== edit.id));
}

export type CachedUser = { id: string; name: string; email: string };
export const readUser = () => read<CachedUser>(USER);

/** Remembers who the offline copy belongs to, discarding anyone else's. */
export function rememberUser(user: CachedUser) {
  const previous = readUser();
  if (previous?.id === user.id) return;
  if (previous) forgetEverything();
  write(USER, { id: user.id, name: user.name, email: user.email });
}

export function forgetEverything() {
  try {
    localStorage.clear();
  } catch {
    // Nothing was stored.
  }
  memory.clear();
  for (const listener of listeners) listener();
}
