import { FRESH_MS, saveTitle } from "./items";
import { fetchTitle, MAX_REQUESTS_PER_TITLE, TmdbError } from "./tmdb";
import type { Kind } from "../shared/types";

// The free Workers plan allows 50 requests and about 10 ms of CPU per run, so each hourly run does a few
// of the titles that are due.
const MAX_REQUESTS = 50;
const MAX_TITLES = 10;

/** Updates the titles that have gone longest without one, so each is refreshed about weekly. */
export async function refreshStalest(env: Env): Promise<number> {
  const now = Date.now();
  // Left over from import previews and removed items.
  await env.DB.prepare("DELETE FROM titles WHERE refreshed_at < ? AND id NOT IN (SELECT title_id FROM list_items WHERE title_id IS NOT NULL)")
    .bind(now - FRESH_MS)
    .run();
  const { results } = await env.DB.prepare(
    `SELECT id, kind FROM titles WHERE refreshed_at < ? AND id IN (SELECT title_id FROM list_items)
      ORDER BY refreshed_at LIMIT ?`,
  )
    .bind(now - FRESH_MS, MAX_TITLES)
    .all<{ id: string; kind: Kind }>();

  let requests = 0;
  let refreshed = 0;
  for (const { id, kind } of results) {
    if (requests + MAX_REQUESTS_PER_TITLE > MAX_REQUESTS) break;
    try {
      const title = await fetchTitle(env.TMDB_TOKEN, kind, Number(id.split(":")[1]));
      requests += title.requests;
      await saveTitle(env.DB, id, kind, title);
      refreshed++;
    } catch (error) {
      if (!(error instanceof TmdbError) || error.status !== 404) throw error;
      // TMDB deleted or merged it. Keep what we have and move on, so it doesn't block the queue.
      requests++;
      await env.DB.prepare("UPDATE titles SET refreshed_at = ? WHERE id = ?").bind(now, id).run();
    }
  }
  return refreshed;
}
