import { useState } from "react";
import { Link } from "wouter";
import { type Item, type Kind, MAX_NOTE } from "../shared/types";
import { ApiError, editItem, useApi, useItems, useOnline } from "./api";
import { Facts, Poster } from "./Poster";
import { ErrorNote, Page } from "./ui";

const HOME = { href: "/", label: "All lists" };

export function Watchlist({ id }: { id: string }) {
  const list = useApi<{ name: string }>(`/lists/${id}`);
  const items = useItems(id);
  const online = useOnline();
  const [kind, setKind] = useState<Kind>("movie");
  const [watched, setWatched] = useState(false);

  const failed = list.error ?? items.error;
  if (failed instanceof ApiError && failed.status === 404) {
    return (
      <Page back={HOME} title="Couldn't open this list">
        <p>It may have been deleted, or you may no longer be a member.</p>
      </Page>
    );
  }
  if (!list.data || !items.data) {
    return <Page back={HOME}>{failed ? <ErrorNote>This list isn't saved on this phone yet. Connect to open it.</ErrorNote> : "Loading…"}</Page>;
  }

  const count = (k: Kind) => items.data!.filter((i) => i.kind === k && !!i.watchedAt === watched).length;
  const visible = items.data.filter((i) => i.kind === kind && !!i.watchedAt === watched);

  return (
    <Page back={HOME} title={list.data.name}>
      {(!online || items.pending > 0) && (
        <p className="muted" role="status">
          {!online && "You're offline. This is your last saved copy. "}
          {items.pending > 0 && `${items.pending} ${items.pending === 1 ? "change" : "changes"} waiting to sync.`}
        </p>
      )}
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
          <ItemRow key={item.id} listId={id} item={item} />
        ))}
      </ul>
      {online && failed && <ErrorNote>Couldn't refresh this list.</ErrorNote>}
    </Page>
  );
}

function ItemRow({ listId, item }: { listId: string; item: Item }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button className="item" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Poster path={item.title?.posterPath} />
        <span className="facts">
          <strong>{item.name}</strong>
          {item.title ? <Facts title={item.title} /> : <span className="muted">No details found</span>}
          {item.note && !open && <span className="note">{item.note}</span>}
        </span>
      </button>
      {open && (
        <div className="details">
          {item.title?.overview && <p>{item.title.overview}</p>}
          {item.addedBy && <p className="muted">Added by {item.addedBy}</p>}
          <Note key={item.note} listId={listId} item={item} />
          <div className="toolbar">
            <button
              onClick={() => editItem({ listId, itemId: item.id, change: { watchedAt: item.watchedAt ? null : Date.now() } })}
            >
              {item.watchedAt ? "Mark unwatched" : "Mark watched"}
            </button>
            <button
              className="quiet danger"
              onClick={() => {
                if (window.confirm(`Remove “${item.name}” from this list?`)) editItem({ listId, itemId: item.id, change: "remove" });
              }}
            >
              Remove
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function Note({ listId, item }: { listId: string; item: Item }) {
  const saved = item.note ?? "";
  const [text, setText] = useState(saved);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        editItem({ listId, itemId: item.id, change: { note: text.trim() } });
      }}
    >
      <label htmlFor={`note-${item.id}`}>Note</label>
      <textarea id={`note-${item.id}`} rows={2} maxLength={MAX_NOTE} value={text} onChange={(e) => setText(e.target.value)} />
      {text.trim() !== saved && <button>Save note</button>}
    </form>
  );
}
