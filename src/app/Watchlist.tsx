import { useState } from "react";
import { Link } from "wouter";
import type { Item, Kind } from "../shared/types";
import { api, useApi } from "./api";
import { Facts, Poster } from "./Poster";
import { ErrorNote, Page, useAction } from "./ui";

const HOME = { href: "/", label: "All lists" };

export function Watchlist({ id }: { id: string }) {
  const list = useApi<{ name: string }>(`/lists/${id}`);
  const items = useApi<Item[]>(`/lists/${id}/items`);
  const [kind, setKind] = useState<Kind>("movie");
  const [watched, setWatched] = useState(false);

  const failed = list.error ?? items.error;
  if (failed && !items.data) {
    return (
      <Page back={HOME} title="Couldn't open this list">
        <p>It may have been deleted, or you may no longer be a member.</p>
      </Page>
    );
  }
  if (!list.data || !items.data) return <Page back={HOME}>Loading…</Page>;

  const count = (k: Kind) => items.data!.filter((i) => i.kind === k && !!i.watchedAt === watched).length;
  const visible = items.data.filter((i) => i.kind === kind && !!i.watchedAt === watched);

  return (
    <Page back={HOME} title={list.data.name}>
      <div className="toolbar">
        <Link href={`/lists/${id}/add`} className="button">
          Add
        </Link>
        <Link href={`/lists/${id}/import`}>Import</Link>
        <Link href={`/lists/${id}/people`}>People</Link>
      </div>

      <div className="segments" role="group" aria-label="Type">
        {(["movie", "tv"] as const).map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === "movie" ? "Movies" : "TV"} {count(k)}
          </button>
        ))}
      </div>
      <label className="check">
        <input type="checkbox" checked={watched} onChange={(e) => setWatched(e.target.checked)} />
        Show watched
      </label>

      {visible.length === 0 && (
        <p>
          {watched ? "Nothing watched here yet." : "Nothing here yet. Search for something to add, or import a list you already have."}
        </p>
      )}
      <ul>
        {visible.map((item) => (
          <ItemRow key={item.id} listId={id} item={item} onChange={items.reload} />
        ))}
      </ul>
      {failed && <ErrorNote>Couldn't refresh this list.</ErrorNote>}
    </Page>
  );
}

function ItemRow({ listId, item, onChange }: { listId: string; item: Item; onChange: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const { busy, run, error } = useAction();
  const path = `/lists/${listId}/items/${item.id}`;
  return (
    <li>
      <button className="item" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Poster path={item.title?.posterPath} />
        <span className="facts">
          <strong>{item.name}</strong>
          {item.title ? <Facts title={item.title} /> : <span className="muted">No details found</span>}
        </span>
      </button>
      {open && (
        <div className="details">
          {item.title?.overview && <p>{item.title.overview}</p>}
          {item.note && <p className="muted">Note: {item.note}</p>}
          {item.addedBy && <p className="muted">Added by {item.addedBy}</p>}
          <div className="toolbar">
            <button
              disabled={busy}
              onClick={() => run(async () => (await api(path, "PATCH", { watched: !item.watchedAt }), onChange()))}
            >
              {item.watchedAt ? "Mark unwatched" : "Mark watched"}
            </button>
            <button
              className="quiet danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Remove “${item.name}” from this list?`)) run(async () => (await api(path, "DELETE"), onChange()));
              }}
            >
              Remove
            </button>
          </div>
          {error}
        </div>
      )}
    </li>
  );
}
