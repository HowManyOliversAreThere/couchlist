import { Hono } from "hono";
import { type Item, type Kind, MAX_NOTE, type Service, type Title } from "../shared/types";
import type { App } from "./app";
import { fetchServices, fetchTitle, search, TmdbError } from "./tmdb";

export const FRESH_MS = 7 * 24 * 60 * 60 * 1000;

type TitleRow = {
  id: string;
  kind: Kind;
  name: string;
  year: number | null;
  overview: string;
  poster_path: string | null;
  runtime: number | null;
  rating: number | null;
  services: string;
  refreshed_at: number;
};

function toTitle(row: TitleRow, country: string): Title {
  const services = JSON.parse(row.services) as Record<string, Service[]>;
  return {
    kind: row.kind,
    tmdbId: Number(row.id.split(":")[1]),
    name: row.name,
    year: row.year,
    overview: row.overview,
    posterPath: row.poster_path,
    runtime: row.runtime,
    rating: row.rating,
    services: services[country] ?? [],
  };
}

/** Returns the cached title, fetching it from TMDB when it is missing or more than a week old. */
async function loadTitle(env: Env, kind: Kind, tmdbId: number): Promise<TitleRow> {
  const id = `${kind}:${tmdbId}`;
  const cached = await env.DB.prepare("SELECT * FROM titles WHERE id = ?").bind(id).first<TitleRow>();
  if (cached && cached.refreshed_at > Date.now() - FRESH_MS) return cached;

  return saveTitle(env.DB, id, kind, await fetchTitle(env.TMDB_TOKEN, kind, tmdbId));
}

export async function saveTitle(
  db: D1Database,
  id: string,
  kind: Kind,
  t: Awaited<ReturnType<typeof fetchTitle>>,
): Promise<TitleRow> {
  const row = await db.prepare(
    `INSERT INTO titles (id, kind, name, year, overview, poster_path, runtime, rating, services, refreshed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, year = excluded.year, overview = excluded.overview,
       poster_path = excluded.poster_path, runtime = excluded.runtime, rating = excluded.rating,
       services = excluded.services, refreshed_at = excluded.refreshed_at
     RETURNING *`,
  )
    .bind(id, kind, t.name, t.year, t.overview, t.posterPath, t.runtime, t.rating, JSON.stringify(t.services), Date.now())
    .first<TitleRow>();
  return row!;
}

async function countryOf(db: D1Database, listId: string): Promise<string> {
  return (await db.prepare("SELECT country FROM lists WHERE id = ?").bind(listId).first<string>("country")) ?? "AU";
}

const isKind = (v: unknown): v is Kind => v === "movie" || v === "tv";
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const readText = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Mounted under /api/lists/:listId, after the membership check. */
export const items = new Hono<App>();

items.onError((error, c) => {
  if (!(error instanceof TmdbError)) throw error;
  if (error.status === 404) return c.json({ error: "title_not_found" }, 404);
  console.error(error.message);
  return c.json({ error: "tmdb_unavailable" }, 502);
});

items.get("/search", async (c) => {
  const query = readText(c.req.query("q"), 200);
  if (!query) return c.json([]);
  return c.json(await search(c.env.TMDB_TOKEN, query));
});

items.get("/services", async (c) => c.json(await fetchServices(c.env.TMDB_TOKEN, await countryOf(c.env.DB, c.req.param("listId")!))));

items.get("/titles/:kind/:tmdbId", async (c) => {
  const kind = c.req.param("kind");
  const tmdbId = Number(c.req.param("tmdbId"));
  if (!isKind(kind) || !isId(tmdbId)) return c.json({ error: "title_not_found" }, 404);
  const country = await countryOf(c.env.DB, c.req.param("listId")!);
  return c.json(toTitle(await loadTitle(c.env, kind, tmdbId), country));
});

items.get("/items", async (c) => {
  const listId = c.req.param("listId")!;
  const country = await countryOf(c.env.DB, listId);
  const { results } = await c.env.DB.prepare(
    `SELECT t.*, i.id AS item_id, i.kind AS item_kind, i.plain_name, i.note, i.position, i.added_at, i.watched_at, u.name AS added_by
       FROM list_items i
       LEFT JOIN titles t ON t.id = i.title_id
       LEFT JOIN user u ON u.id = i.added_by
      WHERE i.list_id = ? ORDER BY i.position, i.added_at DESC`,
  )
    .bind(listId)
    .all<
      TitleRow & {
        item_id: string;
        item_kind: Kind;
        plain_name: string | null;
        note: string | null;
        position: number;
        added_at: number;
        watched_at: number | null;
        added_by: string | null;
      }
    >();
  return c.json(
    results.map(
      (r): Item => ({
        id: r.item_id,
        kind: r.item_kind,
        title: r.id ? toTitle(r, country) : null,
        name: r.plain_name ?? r.name,
        note: r.note,
        position: r.position,
        addedBy: r.added_by,
        addedAt: r.added_at,
        watchedAt: r.watched_at,
      }),
    ),
  );
});

// Body: { kind, tmdbId, note? } for a TMDB title, or { kind, name, note? } for a plain entry.
// Adding something already on the list succeeds without changing it, so imports can be repeated.
items.post("/items", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const kind = body?.kind;
  const name = readText(body?.name, 200);
  if (!isKind(kind) || (!isId(body?.tmdbId) && !name)) return c.json({ error: "invalid_item" }, 400);

  const title = isId(body?.tmdbId) ? await loadTitle(c.env, kind, body.tmdbId) : null;
  const { meta } = await c.env.DB.prepare(
    `INSERT INTO list_items (id, list_id, kind, title_id, plain_name, note, added_by, added_at, position)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, (SELECT COALESCE(MIN(position), 0) - 1 FROM list_items WHERE list_id = ?2)) ON CONFLICT DO NOTHING`,
  )
    .bind(
      crypto.randomUUID(),
      c.req.param("listId")!,
      kind,
      title?.id ?? null,
      title ? null : name,
      readText(body?.note, MAX_NOTE),
      c.get("user").id,
      Date.now(),
    )
    .run();
  return c.json({ added: meta.changes > 0 }, meta.changes > 0 ? 201 : 200);
});

// Body: { watched?, note?, position? }. An empty note clears it.
items.patch("/items/:itemId", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (typeof body?.watched === "boolean") {
    sets.push("watched_at = ?");
    values.push(body.watched ? Date.now() : null);
  }
  if (typeof body?.note === "string") {
    sets.push("note = ?");
    values.push(readText(body.note, MAX_NOTE));
  }
  if (typeof body?.position === "number" && Number.isFinite(body.position)) {
    sets.push("position = ?");
    values.push(body.position);
  }
  if (!sets.length) return c.json({ error: "invalid_item" }, 400);
  const { meta } = await c.env.DB.prepare(`UPDATE list_items SET ${sets.join(", ")} WHERE id = ? AND list_id = ?`)
    .bind(...values, c.req.param("itemId"), c.req.param("listId")!)
    .run();
  return meta.changes ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
});

items.delete("/items/:itemId", async (c) => {
  await c.env.DB.prepare("DELETE FROM list_items WHERE id = ? AND list_id = ?")
    .bind(c.req.param("itemId"), c.req.param("listId")!)
    .run();
  return c.body(null, 204);
});
