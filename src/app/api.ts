import { inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Item } from "../shared/types";
import { applyEdits, type Edit, itemsPath, queueEdit, readCache, readEdits, settledCount, settleEdit, subscribe, writeCache } from "./offline";

export const auth = createAuthClient({
  plugins: [inferAdditionalFields({ user: { welcomed: { type: "boolean", required: false } } })],
});

export type User = { id: string; name: string; email: string };
export type Role = "owner" | "admin";

export class ApiError extends Error {
  constructor(
    public status: number,
    code: string,
  ) {
    super(code);
  }
}

// navigator.onLine stays true on a connection that goes nowhere, so also track whether requests get through.
let reachable = true;
const onlineListeners = new Set<() => void>();
function setReachable(value: boolean) {
  if (value === reachable) return;
  reachable = value;
  for (const listener of onlineListeners) listener();
}

export const isOnline = () => navigator.onLine && reachable;

export function useOnline() {
  return useSyncExternalStore((listener) => {
    onlineListeners.add(listener);
    window.addEventListener("online", listener);
    window.addEventListener("offline", listener);
    return () => {
      onlineListeners.delete(listener);
      window.removeEventListener("online", listener);
      window.removeEventListener("offline", listener);
    };
  }, isOnline);
}

export async function api<T = void>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((e: unknown) => {
    setReachable(false);
    throw e;
  });
  setReachable(true);
  const data = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string })?.error ?? "unknown");
  return data as T;
}

/** Saves a fresh copy, fetching again if an edit landed meanwhile and made the response stale. */
async function refresh(path: string) {
  let before: number;
  let data: unknown;
  do {
    before = settledCount();
    data = await api(path);
  } while (before !== settledCount());
  writeCache(path, data);
}

/** Loads a path, showing the saved copy first. Only list data is saved, never invite links. */
export function useApi<T>(path: string) {
  const saved = path.startsWith("/lists");
  const cached = useSyncExternalStore(subscribe, () => (saved ? readCache<T>(path) : undefined));
  const [fetched, setFetched] = useState<T>();
  const [error, setError] = useState<Error>();
  const reload = useCallback(async () => {
    try {
      if (saved) await refresh(path);
      else setFetched(await api<T>(path));
      setError(undefined);
    } catch (e) {
      // Gone, or no longer ours: don't keep showing the saved copy.
      if (saved && e instanceof ApiError && e.status === 404) writeCache(path, undefined);
      setError(e as Error);
    }
  }, [path, saved]);
  useEffect(() => void reload(), [reload]);
  return { data: saved ? cached : fetched, error, reload };
}

/** A list's items, including edits that haven't reached the server yet. */
export function useItems(listId: string) {
  const { data, ...rest } = useApi<Item[]>(itemsPath(listId));
  const edits = useSyncExternalStore(subscribe, readEdits);
  return { ...rest, data: data && applyEdits(data, edits), pending: edits.filter((e) => e.listId === listId).length };
}

/** Applies an edit straight away and sends it when there's a connection. */
export function editItem(edit: Omit<Edit, "id">) {
  queueEdit(edit);
  void sendEdits();
}

let sending: Promise<void> | undefined;
export function sendEdits(): Promise<void> {
  sending ??= drain().finally(() => (sending = undefined));
  return sending;
}

async function drain() {
  for (let edit = readEdits()[0]; edit; edit = readEdits()[0]) {
    const path = `${itemsPath(edit.listId)}/${edit.itemId}`;
    try {
      if (edit.change === "remove") await api(path, "DELETE");
      else {
        const { watchedAt, ...rest } = edit.change;
        await api(path, "PATCH", { watched: watchedAt === undefined ? undefined : watchedAt !== null, ...rest });
      }
      settleEdit(edit);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      // Offline, signed out, or a server problem: keep the edit and try again later.
      if (status < 400 || status === 401 || status === 429 || status >= 500) return;
      // Someone else removed the item or the list, so drop it here too.
      settleEdit({ ...edit, change: "remove" });
    }
  }
}

/** Sends waiting edits, then saves a fresh copy of every list for offline use. */
export async function syncAll() {
  await sendEdits();
  if (readEdits().length) return;
  try {
    const lists = await api<{ id: string }[]>("/lists");
    writeCache("/lists", lists);
    for (const { id } of lists) {
      for (const path of [`/lists/${id}`, itemsPath(id), `/lists/${id}/services`]) await refresh(path);
    }
  } catch {
    // Offline or signed out. The saved copies stay as they are.
  }
}
