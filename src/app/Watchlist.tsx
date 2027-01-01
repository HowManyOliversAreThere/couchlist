import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { type Item, type Kind, MAX_NOTE } from "../shared/types";
import { ApiError, editItem, useApi, useItems, useOnline } from "./api";
import { formatLength } from "./match";
import { Facts, Poster, servicesLine } from "./Poster";
import { ErrorNote, Page } from "./ui";

const HOME = { href: "/", label: "All lists" };

export function Watchlist({ id }: { id: string }) {
  const list = useApi<{ name: string }>(`/lists/${id}`);
  const items = useItems(id);
  const online = useOnline();
  const [kind, setKind] = useState<Kind>("movie");
  const [watched, setWatched] = useState(false);
  const [openId, setOpenId] = useState<string>();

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

  const shelf = items.data.filter((i) => !!i.watchedAt === watched);
  const visible = shelf.filter((i) => i.kind === kind);
  const open = visible.find((i) => i.id === openId);

  const header = (
    <>
      <div className="links">
        <Link href={`/lists/${id}/people`}>People</Link>
        <Link href={`/lists/${id}/import`}>Import</Link>
      </div>
      <div className="tabs" role="group" aria-label="Type">
        {(["movie", "tv"] as const).map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === "movie" ? "Movies" : "TV"} <span>{shelf.filter((i) => i.kind === k).length}</span>
          </button>
        ))}
      </div>
    </>
  );

  return (
    <Page back={HOME} title={list.data.name} header={header}>
      {(!online || items.pending > 0) && (
        <p className="notice" role="status">
          {!online && "You're offline. This is your last saved copy. "}
          {items.pending > 0 && `${items.pending} ${items.pending === 1 ? "change" : "changes"} waiting to sync.`}
        </p>
      )}
      <div className="chips" role="group" aria-label="Show">
        {[false, true].map((w) => (
          <button key={String(w)} aria-pressed={watched === w} onClick={() => setWatched(w)}>
            {w ? "Watched" : "To watch"}
          </button>
        ))}
      </div>

      {visible.length === 0 && (
        <p className="empty">
          {watched ? "Nothing watched here yet." : "Nothing here yet. Add something, or import a list you already have."}
        </p>
      )}
      <ul className="wall">
        {visible.map((item) => (
          <li key={item.id}>
            <button className="card" onClick={() => setOpenId(item.id)}>
              <Poster path={item.title?.posterPath} name={item.name} large />
              <strong>{item.name}</strong>
              {item.title && (
                <>
                  <span className="muted">{formatLength(item.kind, item.title.runtime) ?? item.title.year}</span>
                  <span className="muted">{servicesLine(item.title, 1)}</span>
                </>
              )}
              {item.note && <span className="note">{item.note}</span>}
            </button>
          </li>
        ))}
      </ul>
      {online && failed && <ErrorNote>Couldn't refresh this list.</ErrorNote>}
      <Link href={`/lists/${id}/add`} className="button float">
        + Add
      </Link>
      {open && <Sheet key={open.id} listId={id} item={open} onClose={() => setOpenId(undefined)} />}
    </Page>
  );
}

function Sheet({ listId, item, onClose }: { listId: string; item: Item; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="sheet-title"
      onClose={onClose}
      // The dialog has no padding, so a click on the element itself is a click outside its content.
      onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
    >
      <div className="sheet">
        <div className="sheet-top">
          <Poster path={item.title?.posterPath} name={item.name} large />
          <div className="facts">
            {/* Takes focus when the sheet opens, so the note field does not bring up the keyboard. */}
            <h2 id="sheet-title" tabIndex={-1}>{item.name}</h2>
            {item.title ? <Facts title={item.title} /> : <span className="muted">No details found</span>}
            {item.addedBy && <span className="muted">Added by {item.addedBy}</span>}
          </div>
        </div>
        {item.title?.overview && <p>{item.title.overview}</p>}
        <Note key={item.note} listId={listId} item={item} />
        <button
          onClick={() => {
            editItem({ listId, itemId: item.id, change: { watchedAt: item.watchedAt ? null : Date.now() } });
            onClose();
          }}
        >
          {item.watchedAt ? "Mark unwatched" : "Mark watched"}
        </button>
        <div className="split">
          <button
            className="quiet danger"
            onClick={() => {
              if (!window.confirm(`Remove “${item.name}” from this list?`)) return;
              editItem({ listId, itemId: item.id, change: "remove" });
              onClose();
            }}
          >
            Remove
          </button>
          <button className="quiet" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </div>
    </dialog>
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
      <label htmlFor="note">Note</label>
      <textarea id="note" rows={2} maxLength={MAX_NOTE} value={text} onChange={(e) => setText(e.target.value)} />
      {text.trim() !== saved && <button className="secondary">Save note</button>}
    </form>
  );
}
