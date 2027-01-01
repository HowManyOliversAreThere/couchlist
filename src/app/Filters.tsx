import { useState } from "react";
import type { Item, Kind } from "../shared/types";
import { ServiceLogo } from "./Services";
import { Sheet } from "./ui";
import { LENGTHS, type Sort, SORTS, serviceOptions, type View } from "./view";

const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
const DIRECTIONS: Record<Exclude<Sort, "custom">, [string, string]> = {
  added: ["Newest first", "Oldest first"],
  title: ["A to Z", "Z to A"],
  length: ["Shortest first", "Longest first"],
  rating: ["Highest first", "Lowest first"],
  year: ["Newest first", "Oldest first"],
};

export function Filters(props: {
  items: Item[];
  kind: Kind;
  view: View;
  setView: (view: View) => void;
  services: string[];
  saveServices: (services: string[]) => void;
  online: boolean;
  onClose: () => void;
}) {
  const { items, kind, view, setView, services, saveServices, online, onClose } = props;
  const [chosen, setChosen] = useState(services);
  // Fixed while the sheet is open, so chips don't jump around under your thumb.
  const [options] = useState(() => serviceOptions(items, services));
  const changed = chosen.length !== services.length || chosen.some((s) => !services.includes(s));

  return (
    <Sheet
      title="Filter and sort"
      onClose={() => {
        if (changed) {
          saveServices(chosen);
          // Choosing services is a request to filter by them; having none leaves nothing to filter by.
          setView({ ...view, onServices: chosen.length > 0 });
        }
        onClose();
      }}
    >
      {(close) => (
        <>
          <h2 tabIndex={-1}>Filter and sort</h2>

          <h3>Sort by</h3>
          <div className="chips" role="group" aria-label="Sort by">
            {(Object.keys(SORTS) as Sort[]).map((sort) => (
              <button
                key={sort}
                className="outline"
                aria-pressed={view.sort === sort}
                onClick={() => setView({ ...view, sort, reverse: false })}
              >
                {SORTS[sort]}
              </button>
            ))}
          </div>
          {view.sort === "custom" ? (
            <p className="muted note-help">Press and hold a poster, then drag it. Everyone on the list shares this order.</p>
          ) : (
            <div className="chips" role="group" aria-label="Direction">
              {DIRECTIONS[view.sort].map((label, i) => (
                <button key={label} aria-pressed={view.reverse === !!i} onClick={() => setView({ ...view, reverse: !!i })}>
                  {label}
                </button>
              ))}
            </div>
          )}

          <h3>{kind === "tv" ? "Average episode length" : "Movie length"}</h3>
          <div className="chips" role="group" aria-label="Length">
            {LENGTHS[kind].map((band) => (
              <button
                key={band.id}
                className="outline"
                aria-pressed={view.lengths[kind].includes(band.id)}
                onClick={() => setView({ ...view, lengths: { ...view.lengths, [kind]: toggle(view.lengths[kind], band.id) } })}
              >
                {band.label}
              </button>
            ))}
          </div>

          <h3>Services you have right now</h3>
          <p className="muted note-help">
            {online ? "Shared with everyone on the list. The number is how many of your titles are on each." : "Connect to change these."}
          </p>
          <div className="chips" role="group" aria-label="Services">
            {options.map(({ name, count }) => (
              <button
                key={name}
                className="outline"
                disabled={!online}
                aria-pressed={chosen.includes(name)}
                onClick={() => setChosen(toggle(chosen, name))}
              >
                <ServiceLogo name={name} decorative />
                {name}
                <span className="count">{count}</span>
              </button>
            ))}
          </div>
          <div className="done">
            <button onClick={close}>Done</button>
          </div>
        </>
      )}
    </Sheet>
  );
}
