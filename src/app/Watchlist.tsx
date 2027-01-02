import { closestCenter, DndContext, type DragEndEvent, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { Link } from "wouter";
import { type Item, type Kind, MAX_NOTE } from "../shared/types";
import { ApiError, api, editItem, useApi, useItems, useOnline } from "./api";
import { Filters } from "./Filters";
import { formatLength } from "./match";
import { readSetting, subscribe, writeCache, writeSetting } from "./offline";
import { Facts, Poster } from "./Poster";
import { ServiceLogos } from "./Services";
import { ErrorNote, Page, Sheet } from "./ui";
import { DEFAULT_VIEW, filterItems, positionAt, SORTS, sortItems, type View } from "./view";

const HOME = { href: "/", label: "All lists" };
const NO_SERVICES: string[] = [];

export function Watchlist({ id, welcome }: { id: string; welcome?: ReactNode }) {
  const list = useApi<{ name: string; services?: string[] }>(`/lists/${id}`);
  const items = useItems(id);
  const online = useOnline();
  const view = useSyncExternalStore(subscribe, () => readSetting<View>(`view:${id}`)) ?? DEFAULT_VIEW;
  const setView = (next: View) => writeSetting(`view:${id}`, next);
  const [kind, setKind] = useState<Kind>("movie");
  const [watched, setWatched] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const [filtering, setFiltering] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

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

  const services = list.data.services ?? NO_SERVICES;
  const shelf = items.data.filter((i) => !!i.watchedAt === watched);
  const matching = filterItems(shelf, view, services);
  const visible = sortItems(
    matching.filter((i) => i.kind === kind),
    view,
  );
  const total = shelf.filter((i) => i.kind === kind).length;
  const open = visible.find((i) => i.id === openId);
  const filters = (view.onServices && services.length ? 1 : 0) + (view.lengths[kind].length ? 1 : 0);

  async function saveServices(next: string[]) {
    setSaveFailed(false);
    writeCache(`/lists/${id}`, { ...list.data, services: next });
    try {
      await api(`/lists/${id}`, "PATCH", { services: next });
    } catch {
      setSaveFailed(true);
      await list.reload();
    }
  }

  const move = (from: number, to: number) => {
    const item = visible[from];
    if (item && from !== to) editItem({ listId: id, itemId: item.id, change: { position: positionAt(visible, from, to) } });
  };

  const header = (
    <div className="tabs" role="group" aria-label="Type">
      {(["movie", "tv"] as const).map((k) => (
        <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
          {k === "movie" ? "Movies" : "TV"} <span>{matching.filter((i) => i.kind === k).length}</span>
        </button>
      ))}
    </div>
  );

  const links = (
    <>
      <Link href={`/lists/${id}/people`}>People</Link>
      <Link href={`/lists/${id}/import`}>Import</Link>
    </>
  );

  return (
    <Page back={HOME} title={list.data.name} links={links} header={header}>
      {(!online || items.pending > 0) && (
        <p className="notice" role="status">
          {!online && "You're offline. This is your last saved copy. "}
          {items.pending > 0 && `${items.pending} ${items.pending === 1 ? "change" : "changes"} waiting to sync.`}
        </p>
      )}
      <div className="bar">
        <div className="chips" role="group" aria-label="Show">
          {[false, true].map((w) => (
            <button key={String(w)} aria-pressed={watched === w} onClick={() => setWatched(w)}>
              {w ? "Watched" : "To watch"}
            </button>
          ))}
        </div>
        <div className="chips">
        <button
          className="outline"
          aria-pressed={view.onServices && services.length > 0}
          onClick={() => (services.length ? setView({ ...view, onServices: !view.onServices }) : setFiltering(true))}
        >
          Our services
        </button>
        <button
          className="outline icon"
          aria-label="Filter and sort"
          title="Filter and sort"
          aria-haspopup="dialog"
          onClick={() => setFiltering(true)}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M3 7h9m6 0h3M3 17h3m6 0h9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="15" cy="7" r="2.7" fill="none" stroke="currentColor" strokeWidth="2.2" />
            <circle cx="9" cy="17" r="2.7" fill="none" stroke="currentColor" strokeWidth="2.2" />
          </svg>
        </button>
        </div>
      </div>
      <p className="muted" role="status">
        {filters > 0 && `${visible.length} of ${total} · `}
        {SORTS[view.sort]}
        {filters > 0 && (
          <button
            className="quiet"
            onClick={() => setView({ ...view, onServices: false, lengths: { ...view.lengths, [kind]: [] } })}
          >
            Clear filters
          </button>
        )}
      </p>
      {saveFailed && <ErrorNote>Your services weren't saved. Try again.</ErrorNote>}

      {visible.length === 0 && (
        <p className="empty">
          {total > 0
            ? "Nothing matches these filters."
            : watched
              ? "Nothing watched here yet."
              : "Nothing here yet. Add something, or import a list you already have."}
        </p>
      )}
      <Wall items={visible} sortable={view.sort === "custom"} onMove={move} onOpen={setOpenId} />
      {online && failed && <ErrorNote>Couldn't refresh this list.</ErrorNote>}
      <Link href={`/lists/${id}/add`} className="button float">
        + Add
      </Link>
      {welcome}
      {open && (
        <Details
          key={open.id}
          listId={id}
          item={open}
          moveToTop={view.sort === "custom" && visible[0] !== open ? () => move(visible.indexOf(open), 0) : undefined}
          onClose={() => setOpenId(undefined)}
        />
      )}
      {filtering && (
        <Filters
          items={shelf}
          {...{ kind, view, setView, services, saveServices, online }}
          onClose={() => setFiltering(false)}
        />
      )}
    </Page>
  );
}

function Wall(props: { items: Item[]; sortable: boolean; onMove: (from: number, to: number) => void; onOpen: (id: string) => void }) {
  const { items, sortable, onMove, onOpen } = props;
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    // A hold, so that swiping still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    // Space picks up; Enter is left to open the details.
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over) onMove(items.findIndex((i) => i.id === active.id), items.findIndex((i) => i.id === over.id));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items} strategy={rectSortingStrategy} disabled={!sortable}>
        <ul className={sortable ? "wall sortable" : "wall"}>
          {items.map((item) => (
            <Card key={item.id} item={item} sortable={sortable} onOpen={onOpen} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function Card({ item, sortable, onOpen }: { item: Item; sortable: boolean; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return (
    <li ref={setNodeRef} className={isDragging ? "dragging" : undefined} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <button
        className="card"
        {...(sortable && { ...listeners, "aria-describedby": attributes["aria-describedby"], "aria-roledescription": "sortable" })}
        onClick={() => onOpen(item.id)}
      >
        <Poster path={item.title?.posterPath} name={item.name} large />
        <strong>{item.name}</strong>
        {item.title && (
          <>
            <span className="muted">{formatLength(item.kind, item.title.runtime) ?? item.title.year}</span>
            <ServiceLogos title={item.title} max={3} />
          </>
        )}
        {item.note && <span className="note">{item.note}</span>}
      </button>
    </li>
  );
}

function Details(props: { listId: string; item: Item; moveToTop?: () => void; onClose: () => void }) {
  const { listId, item, moveToTop, onClose } = props;
  return (
    <Sheet title={item.name} onClose={onClose}>
      {(close) => (
        <>
          <div className="sheet-top">
            <Poster path={item.title?.posterPath} name={item.name} large />
            <div className="facts">
              {/* Takes focus when the sheet opens, so the note field does not bring up the keyboard. */}
              <h2 id="sheet-title" tabIndex={-1}>
                {item.name}
              </h2>
              {item.title ? <Facts title={item.title} /> : <span className="muted">No details found</span>}
              {item.title?.rating && <span className="muted">Rated {item.title.rating.toFixed(1)} out of 10</span>}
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
            {moveToTop && (
              <button
                className="quiet"
                onClick={() => {
                  moveToTop();
                  close();
                }}
              >
                Move to top
              </button>
            )}
            <button className="quiet" onClick={close}>
              Close
            </button>
          </div>
        </>
      )}
    </Sheet>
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
