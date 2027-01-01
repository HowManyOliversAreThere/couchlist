import { createContext, type ReactNode, useContext, useMemo, useSyncExternalStore } from "react";
import type { ServiceInfo, Title } from "../shared/types";
import { useApi } from "./api";
import { serviceLogos, serviceNames } from "./match";
import { readCache, subscribe } from "./offline";

const NONE: string[] = [];
const Context = createContext({ logos: new Map<string, string>(), mine: NONE });

/** Gives everything inside it the logos, and the services this list's members have. */
export function ServicesFor({ listId, children }: { listId: string; children: ReactNode }) {
  const { data } = useApi<ServiceInfo[]>(`/lists/${listId}/services`);
  const list = useSyncExternalStore(subscribe, () => readCache<{ services?: string[] }>(`/lists/${listId}`));
  const mine = list?.services ?? NONE;
  const value = useMemo(() => ({ logos: serviceLogos(data ?? []), mine }), [data, mine]);
  return <Context value={value}>{children}</Context>;
}

export function ServiceLogo({ name, decorative }: { name: string; decorative?: boolean }) {
  const path = useContext(Context).logos.get(name);
  // Not every service has a logo, and logos may not have loaded yet, so fall back to the name.
  if (!path) return decorative ? null : <span className="service-name">{name}</span>;
  return <img className="logo" src={`https://image.tmdb.org/t/p/w92${path}`} alt={decorative ? "" : name} title={name} loading="lazy" />;
}

/** The services a title is on, starting with the ones you have. */
export function ServiceLogos({ title, max = Infinity }: { title: Title; max?: number }) {
  const { mine } = useContext(Context);
  const names = serviceNames(title.services);
  if (!names.length) return <span className="muted">Not streaming</span>;
  const ordered = [...names.filter((n) => mine.includes(n)), ...names.filter((n) => !mine.includes(n))];
  const shown = ordered.slice(0, max);
  return (
    <span className="logos">
      {shown.map((name) => (
        <ServiceLogo key={name} name={name} />
      ))}
      {ordered.length > shown.length && <span className="muted">+{ordered.length - shown.length}</span>}
    </span>
  );
}
