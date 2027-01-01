import type { Title } from "../shared/types";
import { formatLength, serviceNames } from "./match";

export function Poster({ path }: { path: string | null | undefined }) {
  // The name is always next to the poster, so the image is decorative.
  return (
    <span className="poster">
      {path && <img src={`https://image.tmdb.org/t/p/w154${path}`} alt="" loading="lazy" width={56} height={84} />}
    </span>
  );
}

/** "2022 · 1h 42m" and the services it is on. */
export function Facts({ title }: { title: Title }) {
  const services = serviceNames(title.services);
  const shown = services.slice(0, 4);
  return (
    <>
      <span className="muted">{[title.year, formatLength(title.kind, title.runtime)].filter(Boolean).join(" · ")}</span>
      <span className="muted">
        {shown.length ? shown.join(", ") : "Not streaming"}
        {services.length > shown.length && ` +${services.length - shown.length}`}
      </span>
    </>
  );
}
