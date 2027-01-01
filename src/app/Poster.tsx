import type { Title } from "../shared/types";
import { formatLength, serviceNames } from "./match";

/** Without artwork, `name` is set as a title card instead. Names always appear beside the poster too, so it is decorative. */
export function Poster({ path, name, large }: { path: string | null | undefined; name?: string; large?: boolean }) {
  return (
    <span className="poster" aria-hidden="true">
      {path ? <img src={`https://image.tmdb.org/t/p/${large ? "w342" : "w154"}${path}`} alt="" loading="lazy" /> : name}
    </span>
  );
}

export function servicesLine(title: Title, max = 4): string {
  const services = serviceNames(title.services);
  if (!services.length) return "Not streaming";
  return services.slice(0, max).join(", ") + (services.length > max ? ` +${services.length - max}` : "");
}

/** "2022 · 1h 42m" and the services it is on. */
export function Facts({ title }: { title: Title }) {
  return (
    <>
      <span className="muted">{[title.year, formatLength(title.kind, title.runtime)].filter(Boolean).join(" · ")}</span>
      <span className="muted">{servicesLine(title)}</span>
    </>
  );
}
