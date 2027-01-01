import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { SearchResult, Title } from "../shared/types";
import { ResultFacts, useSearch } from "./Add";
import { api, useItems } from "./api";
import { eachLimit, type Entry, hintNamesService, noteFromHint, parseNote, rank } from "./match";
import { Facts, Poster } from "./Poster";
import { ErrorNote, Page } from "./ui";

type Group = "check" | "clear" | "none" | "other" | "done";
type Row = {
  key: number;
  entry: Entry;
  /** Null until matched. */
  group: Group | null;
  candidates: SearchResult[];
  /** Null means "add without details". */
  choice: SearchResult | null;
  title: Title | null;
  ticked: boolean;
  failed?: boolean;
};

const GROUPS: [Group, string, string][] = [
  ["check", "Check these", "Our best guess is shown. Tick it if it's right, or change it."],
  ["none", "Not found", "Change one to search again, or tick it to add it without details."],
  ["clear", "Clear matches", "These look right, so they're already ticked."],
  ["other", "Probably not movies or shows", "Left out unless you tick them."],
  ["done", "Already on your list", ""],
];

// A phone may drop a background tab, so the review survives a reload.
const draftKey = (id: string) => `import:${id}`;
function loadDraft(id: string): Row[] {
  try {
    return JSON.parse(localStorage.getItem(draftKey(id)) ?? "[]") as Row[];
  } catch {
    return [];
  }
}

export function Import({ id }: { id: string }) {
  const items = useItems(id);
  const [text, setText] = useState("");
  const [rows, setRows] = useState(() => loadDraft(id));
  const [busy, setBusy] = useState<"match" | "add" | null>(null);
  const [, navigate] = useLocation();

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        if (rows.length) localStorage.setItem(draftKey(id), JSON.stringify(rows));
        else localStorage.removeItem(draftKey(id));
      } catch {
        // Storage can be full or blocked; the import still works without a draft.
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [id, rows]);

  const update = useCallback(
    (key: number, change: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r))),
    [],
  );

  // Stops background matching when the person leaves the page or starts over.
  const runId = useRef(0);
  useEffect(() => () => void runId.current++, []);

  async function matchAll(pending: Row[]) {
    const run = ++runId.current;
    setBusy("match");
    const onList = new Set(items.data?.flatMap((i) => (i.title ? [`${i.title.kind}:${i.title.tmdbId}`] : [])));
    await eachLimit(pending, 4, async (row) => {
      if (run !== runId.current) return;
      try {
        const change = await matchRow(id, row.entry, onList);
        if (run === runId.current) update(row.key, { ...change, failed: false });
      } catch {
        if (run === runId.current) update(row.key, { failed: true });
      }
    });
    if (run === runId.current) setBusy(null);
  }

  function start() {
    const fresh = parseNote(text).map(
      (entry, key): Row => ({ key, entry, group: null, candidates: [], choice: null, title: null, ticked: false }),
    );
    setRows(fresh);
    void matchAll(fresh);
  }

  async function addTicked() {
    setBusy("add");
    let failures = 0;
    // The list shows newest first, so adding in reverse keeps the note's order.
    await eachLimit(rows.filter((r) => r.ticked).reverse(), 4, async (row) => {
      const { choice, entry } = row;
      try {
        await api(`/lists/${id}/items`, "POST", {
          ...(choice ? { kind: choice.kind, tmdbId: choice.tmdbId } : { kind: entry.kind ?? "movie", name: entry.title }),
          note: noteFromHint(entry.hint),
        });
        setRows((all) => all.filter((r) => r.key !== row.key));
      } catch {
        failures++;
        update(row.key, { failed: true });
      }
    });
    // So the list opens complete, not with the copy saved before the import.
    await items.reload();
    setBusy(null);
    if (!failures && !rows.some((r) => !r.ticked && (r.group === "check" || r.group === "none"))) {
      localStorage.removeItem(draftKey(id));
      navigate(`/lists/${id}`);
    }
  }

  const back = { href: `/lists/${id}`, label: "Back to list" };
  if (!rows.length) {
    return (
      <Page back={back} title="Import a list">
        <p>Paste your note with one title per line. You'll check the matches before anything is added.</p>
        <p className="muted">Tip: a line that just says “Movies”, “TV” or “Books” tells us what's below it.</p>
        <label htmlFor="note">Your list</label>
        <textarea id="note" rows={10} value={text} onChange={(e) => setText(e.target.value)} />
        <button disabled={!parseNote(text).length || !items.data} onClick={start}>
          Find matches
        </button>
        {items.error && <ErrorNote>Couldn't load your list. Check your connection and reload.</ErrorNote>}
      </Page>
    );
  }

  const unmatched = rows.filter((r) => !r.group);
  const ticked = rows.filter((r) => r.ticked).length;
  const failedToAdd = rows.some((r) => r.group && r.failed);
  return (
    <Page back={back} title="Check your matches">
      {busy === "match" && (
        <p role="status">
          Matched {rows.length - unmatched.length} of {rows.length}…
          <progress max={rows.length} value={rows.length - unmatched.length} />
        </p>
      )}
      {!busy && unmatched.length > 0 && (
        <div className="panel">
          <p>{unmatched.length === 1 ? "1 line hasn't" : `${unmatched.length} lines haven't`} been matched yet.</p>
          <button disabled={!items.data} onClick={() => matchAll(unmatched)}>
            Continue matching
          </button>
        </div>
      )}
      {GROUPS.map(([group, heading, help]) => {
        const members = rows.filter((r) => r.group === group);
        return (
          members.length > 0 && (
            <section key={group}>
              <h2>
                {heading} ({members.length})
              </h2>
              {help && <p className="muted">{help}</p>}
              <ul>
                {members.map((row) => (
                  <ReviewRow key={row.key} listId={id} row={row} update={update} locked={busy === "add"} />
                ))}
              </ul>
            </section>
          )
        );
      })}
      <button
        className="quiet danger"
        disabled={busy === "add"}
        onClick={() => {
          if (!window.confirm("Discard this import? Titles you've already added stay on your list.")) return;
          runId.current++;
          setBusy(null);
          setRows([]);
        }}
      >
        Discard the rest
      </button>
      <div className="sticky">
        {failedToAdd && <ErrorNote>Some titles weren't added. They're still ticked, so you can try again.</ErrorNote>}
        <button disabled={!ticked || busy !== null} onClick={addTicked}>
          {busy === "add" ? `Adding, ${ticked} to go…` : `Add ${ticked} ${ticked === 1 ? "title" : "titles"}`}
        </button>
      </div>
    </Page>
  );
}

const titlePath = (listId: string, r: SearchResult) => `/lists/${listId}/titles/${r.kind}/${r.tmdbId}`;

async function matchRow(listId: string, entry: Entry, onList: Set<string>): Promise<Partial<Row>> {
  const find = (q: string) => api<SearchResult[]>(`/lists/${listId}/search?q=${encodeURIComponent(q)}`);
  let ranked = rank(entry, await find(entry.title));
  // TMDB needs every word to match, so "The Silo" misses "Silo".
  const short = entry.title.replace(/^(the|a|an)\s+(?=\S)/i, "");
  if (!ranked.confident && short !== entry.title) {
    ranked = rank(entry, [
      ...new Map([...ranked.candidates, ...(await find(short))].map((r) => [`${r.kind}:${r.tmdbId}`, r])).values(),
    ]);
  }
  const { candidates, rivals } = ranked;
  let { confident } = ranked;
  let choice = candidates[0];
  if (!choice) return { candidates, choice: null, title: null, group: entry.notScreen ? "other" : "none", ticked: false };

  let title = await api<Title>(titlePath(listId, choice));
  // A note like "(SBS)" can settle which of several same-named titles was meant.
  if (rivals > 0 && entry.hint) {
    const others = await Promise.all(candidates.slice(1, 1 + Math.min(rivals, 2)).map((c) => api<Title>(titlePath(listId, c))));
    const matching = [title, ...others].flatMap((t, i) => (hintNamesService(entry.hint, t.services) ? [i] : []));
    if (matching.length === 1) {
      choice = candidates[matching[0]!]!;
      title = [title, ...others][matching[0]!]!;
      confident = rivals <= 2;
    }
  }
  // Same-named short films are a common false match.
  if (choice.kind === "movie" && (title.runtime ?? 0) < 40) confident = false;

  const done = onList.has(`${choice.kind}:${choice.tmdbId}`) && confident;
  const group: Group = done ? "done" : entry.notScreen ? "other" : confident ? "clear" : "check";
  return { candidates, choice, title, group, ticked: group === "clear" };
}

const ReviewRow = memo(function ReviewRow(props: {
  listId: string;
  row: Row;
  update: (key: number, change: Partial<Row>) => void;
  locked: boolean;
}) {
  const { listId, row, update, locked } = props;
  const { entry, choice, title } = row;
  const [changing, setChanging] = useState(false);

  async function choose(next: SearchResult | null) {
    setChanging(false);
    update(row.key, { choice: next, title: null, ticked: true, failed: false });
    if (!next) return;
    try {
      update(row.key, { title: await api<Title>(titlePath(listId, next)) });
    } catch {
      // Only the length and services are missing; adding the title fetches them again.
    }
  }

  return (
    <li>
      <div className="row">
        <label className="item">
          <input type="checkbox" checked={row.ticked} disabled={locked} onChange={(e) => update(row.key, { ticked: e.target.checked })} />
          <Poster path={choice?.posterPath} />
          <span className="facts">
            <strong>{choice?.name ?? entry.title}</strong>
            {title ? (
              <>
                <span className="muted">{title.kind === "movie" ? "Movie" : "TV"}</span>
                <Facts title={title} max={4} />
              </>
            ) : (
              <span className="muted">
                {choice ? [choice.kind === "movie" ? "Movie" : "TV", choice.year].filter(Boolean).join(" · ") : "No details"}
              </span>
            )}
            <span className="muted">You wrote: {entry.line}</span>
          </span>
        </label>
        <button className="quiet" disabled={locked} aria-expanded={changing} onClick={() => setChanging(!changing)}>
          {changing ? "Close" : "Change"}
        </button>
      </div>
      {changing && <Chooser listId={listId} row={row} choose={choose} />}
    </li>
  );
});

function Chooser({ listId, row, choose }: { listId: string; row: Row; choose: (r: SearchResult | null) => void }) {
  const [query, setQuery] = useState("");
  const search = useSearch(listId, query);
  const options = query.trim() ? (search?.results ?? []) : row.candidates;
  return (
    <div className="details">
      <label htmlFor={`find-${row.key}`}>Search for something else</label>
      <input id={`find-${row.key}`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      {search?.failed && <ErrorNote>Search isn't working right now.</ErrorNote>}
      <ul>
        {options.map((r) => (
          <li key={`${r.kind}:${r.tmdbId}`}>
            <button className="item" onClick={() => choose(r)}>
              <ResultFacts result={r} />
            </button>
          </li>
        ))}
      </ul>
      <button className="quiet" onClick={() => choose(null)}>
        Use “{row.entry.title}” without details
      </button>
    </div>
  );
}
