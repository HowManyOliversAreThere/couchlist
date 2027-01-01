import { useEffect, useState } from "react";
import type { Kind, SearchResult } from "../shared/types";
import { api, useItems, useOnline } from "./api";
import { Poster } from "./Poster";
import { ErrorNote, Page, useAction } from "./ui";

const keyOf = (r: { kind: Kind; tmdbId: number }) => `${r.kind}:${r.tmdbId}`;

/** Searches as you type. Only the latest query's results are ever shown. */
export function useSearch(listId: string, query: string) {
  const [state, setState] = useState<{ query: string; results: SearchResult[]; failed: boolean }>();
  const q = query.trim();
  useEffect(() => {
    if (!q) return setState(undefined);
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const results = await api<SearchResult[]>(`/lists/${listId}/search?q=${encodeURIComponent(q)}`);
        if (current) setState({ query: q, results: results.sort((a, b) => b.popularity - a.popularity), failed: false });
      } catch {
        if (current) setState({ query: q, results: [], failed: true });
      }
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [listId, q]);
  return state;
}

export function Add({ id }: { id: string }) {
  const items = useItems(id);
  const online = useOnline();
  const [query, setQuery] = useState("");
  const search = useSearch(id, query);
  const { busy, run, error } = useAction();
  const onList = new Set(items.data?.flatMap((i) => (i.title ? [keyOf(i.title)] : [])));
  const plain = new Set(items.data?.filter((i) => !i.title).map((i) => `${i.kind}:${i.name.toLowerCase()}`));

  const add = (body: object) => run(async () => (await api(`/lists/${id}/items`, "POST", body), items.reload()));

  return (
    <Page back={{ href: `/lists/${id}`, label: "Back to list" }} title="Add">
      <label htmlFor="q">Movie or show</label>
      <input id="q" type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus autoComplete="off" />
      {!online && <p>You're offline. Connect to search and add titles.</p>}
      {error}
      {online && search?.failed && <ErrorNote>Search isn't working right now. Try again in a moment.</ErrorNote>}
      <ul aria-live="polite">
        {search?.results.map((r) => (
          <li key={keyOf(r)} className="row">
            <ResultFacts result={r} />
            {onList.has(keyOf(r)) ? (
              <span className="muted">On list</span>
            ) : (
              <button className="quiet" disabled={busy} aria-label={`Add ${r.name}`} onClick={() => add({ kind: r.kind, tmdbId: r.tmdbId })}>
                Add
              </button>
            )}
          </li>
        ))}
      </ul>
      {search && !search.failed && (
        <div className="panel">
          <p>{search.results.length ? "Not there?" : "No matches."} You can add “{search.query}” without details.</p>
          <div className="toolbar">
            {(["movie", "tv"] as const).map((kind) => (
              <button
                key={kind}
                className="quiet"
                disabled={busy || plain.has(`${kind}:${search.query.toLowerCase()}`)}
                onClick={() => add({ kind, name: search.query })}
              >
                {plain.has(`${kind}:${search.query.toLowerCase()}`) ? "Added" : kind === "movie" ? "Add as movie" : "Add as show"}
              </button>
            ))}
          </div>
        </div>
      )}
    </Page>
  );
}

export function ResultFacts({ result }: { result: SearchResult }) {
  return (
    <span className="item">
      <Poster path={result.posterPath} />
      <span className="facts">
        <strong>{result.name}</strong>
        <span className="muted">{[result.kind === "movie" ? "Movie" : "TV", result.year].filter(Boolean).join(" · ")}</span>
      </span>
    </span>
  );
}
