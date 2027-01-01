export const MAX_NOTE = 500;

export type Kind = "movie" | "tv";
export type Service = { id: number; name: string; free: boolean };

export type ServiceInfo = { name: string; logoPath: string };

export type SearchResult = {
  kind: Kind;
  tmdbId: number;
  name: string;
  originalName: string;
  year: number | null;
  posterPath: string | null;
  popularity: number;
  votes: number;
};

export type Title = {
  kind: Kind;
  tmdbId: number;
  name: string;
  year: number | null;
  overview: string;
  posterPath: string | null;
  runtime: number | null;
  rating: number | null;
  /** Subscription and free services in the list's country. Excludes rent and buy. */
  services: Service[];
};

export type Item = {
  id: string;
  kind: Kind;
  /** Null for a plain entry that isn't matched to TMDB. */
  title: Title | null;
  name: string;
  note: string | null;
  /** Place in the shared custom order, lowest first. */
  position: number;
  addedBy: string | null;
  addedAt: number;
  watchedAt: number | null;
};
