import type { Kind, SearchResult, Service, ServiceInfo } from "../shared/types";

const BASE = "https://api.themoviedb.org/3";
// Each season is one request, and the free Workers plan allows 50 per invocation.
const MAX_SEASONS = 20;
export const MAX_REQUESTS_PER_TITLE = MAX_SEASONS + 1;

export class TmdbError extends Error {
  constructor(public status: number) {
    super(`TMDB responded with ${status}`);
  }
}

async function get(token: string, path: string, query: Record<string, string> = {}, cacheSeconds = 0): Promise<Response> {
  const res = await fetch(`${BASE}${path}?${new URLSearchParams(query)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    ...(cacheSeconds && { cf: { cacheEverything: true, cacheTtl: cacheSeconds } }),
  });
  if (!res.ok) throw new TmdbError(res.status);
  return res;
}

/** Every streaming service in a country, with its logo. These rarely change, so Cloudflare keeps a copy for a day. */
export async function fetchServices(token: string, country: string): Promise<ServiceInfo[]> {
  const byKind = await Promise.all(
    ["movie", "tv"].map(async (kind) => {
      const res = await get(token, `/watch/providers/${kind}`, { watch_region: country }, 24 * 60 * 60);
      return (await res.json<{ results: { provider_name: string; logo_path: string | null }[] }>()).results;
    }),
  );
  const logos = new Map(byKind.flat().flatMap((p) => (p.logo_path ? [[p.provider_name, p.logo_path] as const] : [])));
  return [...logos].map(([name, logoPath]) => ({ name, logoPath }));
}

type RawTitle = {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path: string | null;
  overview?: string;
  popularity?: number;
  vote_count?: number;
  vote_average?: number;
  adult?: boolean;
};
type RawProvider = { provider_id: number; provider_name: string };
type RawDetails = RawTitle & {
  runtime?: number;
  seasons?: { season_number: number; episode_count: number }[];
  "watch/providers": { results: Record<string, Partial<Record<"flatrate" | "free" | "ads", RawProvider[]>>> };
};

const yearOf = (raw: RawTitle) => Number((raw.release_date || raw.first_air_date || "").slice(0, 4)) || null;

export async function search(token: string, query: string): Promise<SearchResult[]> {
  const byKind = await Promise.all(
    (["movie", "tv"] as const).map(async (kind) => {
      // No region: it would replace original release years with local re-release years.
      const res = await get(token, `/search/${kind}`, { query, include_adult: "false" });
      const { results } = await res.json<{ results: RawTitle[] }>();
      return results.slice(0, 8).map((r): SearchResult => {
        const name = r.title ?? r.name ?? "";
        return {
          kind,
          tmdbId: r.id,
          name,
          originalName: r.original_title ?? r.original_name ?? name,
          year: yearOf(r),
          posterPath: r.poster_path,
          popularity: r.popularity ?? 0,
          votes: r.vote_count ?? 0,
        };
      });
    }),
  );
  return byKind.flat();
}

/** TMDB's show-level runtime is often blank, so average the real episodes and skip specials. */
async function averageEpisode(token: string, id: number, seasons: RawDetails["seasons"] = []) {
  const numbers = seasons
    .filter((s) => s.season_number > 0 && s.episode_count > 0)
    .map((s) => s.season_number)
    .slice(-MAX_SEASONS);
  const runtimes = await Promise.all(
    numbers.map(async (n) => {
      // Season responses are large and only episodes have a runtime, so scanning is much cheaper than parsing.
      const text = await (await get(token, `/tv/${id}/season/${n}`)).text();
      return [...text.matchAll(/"runtime":(\d+)/g)].map((m) => Number(m[1])).filter((m) => m > 0);
    }),
  );
  const all = runtimes.flat();
  const runtime = all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : null;
  return { runtime, requests: numbers.length };
}

function readServices(results: RawDetails["watch/providers"]["results"]): Record<string, Service[]> {
  return Object.fromEntries(
    Object.entries(results).flatMap(([country, offers]) => {
      const services = new Map<number, Service>();
      for (const type of ["flatrate", "free", "ads"] as const) {
        for (const p of offers[type] ?? []) {
          if (!services.has(p.provider_id)) {
            services.set(p.provider_id, { id: p.provider_id, name: p.provider_name, free: type !== "flatrate" });
          }
        }
      }
      return services.size ? [[country, [...services.values()]]] : [];
    }),
  );
}

export async function fetchTitle(token: string, kind: Kind, id: number) {
  const res = await get(token, `/${kind}/${id}`, { append_to_response: "watch/providers" });
  const raw = await res.json<RawDetails>();
  const length = kind === "movie" ? { runtime: raw.runtime || null, requests: 0 } : await averageEpisode(token, id, raw.seasons);
  return {
    name: raw.title ?? raw.name ?? "",
    year: yearOf(raw),
    overview: raw.overview ?? "",
    posterPath: raw.poster_path,
    runtime: length.runtime,
    rating: raw.vote_count ? (raw.vote_average ?? null) : null,
    services: readServices(raw["watch/providers"].results),
    /** How many TMDB requests this took. */
    requests: length.requests + 1,
  };
}
