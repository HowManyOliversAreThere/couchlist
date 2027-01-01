import type { Title } from "../shared/types";
import { formatLength } from "./match";
import { ServiceLogos } from "./Services";

/** Without artwork, `name` is set as a title card instead. Names always appear beside the poster too, so it is decorative. */
export function Poster({ path, name, large }: { path: string | null | undefined; name?: string; large?: boolean }) {
  return (
    <span className="poster" aria-hidden="true">
      {path ? <img src={`https://image.tmdb.org/t/p/${large ? "w342" : "w154"}${path}`} alt="" loading="lazy" /> : name}
    </span>
  );
}

/** "2022 · 1h 42m" and the services it is on. */
export function Facts({ title, max }: { title: Title; max?: number }) {
  return (
    <>
      <span className="muted">{[title.year, formatLength(title.kind, title.runtime)].filter(Boolean).join(" · ")}</span>
      <ServiceLogos title={title} max={max} />
    </>
  );
}
