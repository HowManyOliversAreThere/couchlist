import type { Kind, SearchResult, Service, ServiceInfo } from "../shared/types";

export type Entry = {
  /** The line as pasted. */
  line: string;
  title: string;
  /** Anything in brackets or after a dash: often a service, sometimes a comment. */
  hint: string;
  /** From the heading above the line, if there was one. */
  kind: Kind | null;
  /** Looks like a book or other non-screen entry, so it starts unticked. */
  notScreen: boolean;
};

const HEADINGS: [RegExp, Kind | "other"][] = [
  [/^(movies?|films?)\s*:?$/i, "movie"],
  [/^(tv|tv shows?|shows|series|tv series)\s*:?$/i, "tv"],
  [/^(books?|other|audiobooks?)\s*:?$/i, "other"],
];

/** Lowercase, no accents or punctuation, no leading article. */
export function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/\bcolour/g, "color")
    .replace(/[-–—:/]/g, " ")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(the|a|an) (?=.)/, "");
}

export function parseNote(text: string): Entry[] {
  const entries: Entry[] = [];
  const seen = new Set<string>();
  let section: Kind | "other" | null = null;
  for (const raw of text.split(/\r?\n/)) {
    // Keep exports checkboxes as [ ], [x] or ☐ / ☑.
    const line = raw.replace(/^\s*(\[[ x]?\]|[☐☑☒•])\s*/i, "").trim();
    if (!line) continue;
    const heading = HEADINGS.find(([pattern]) => pattern.test(line));
    if (heading) {
      section = heading[1];
      continue;
    }
    const brackets = [...line.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]!.trim());
    const [name = "", ...rest] = line
      .replace(/\([^)]*\)/g, " ")
      .replace(/^[\s*-]+|[\s*]+$/g, "")
      .split(/\s+[-–—]\s+/);
    const title = name.replace(/\s+/g, " ").trim();
    if (!title) continue;
    const kind = section === "other" ? null : section;
    const key = `${section}:${normalise(title) || title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const hint = [...brackets, ...rest].join(", ").trim();
    entries.push({ line, title, hint, kind, notScreen: section === "other" || /\b(book|audiobook|author)\b/i.test(hint) });
  }
  return entries;
}

/** 0 to 1: shared letter pairs, which copes with small typos. */
function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const pairs = (s: string) => Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2));
  const left = pairs(a);
  const right = pairs(b);
  const total = left.length + right.length;
  let shared = 0;
  for (const p of left) {
    const at = right.indexOf(p);
    if (at >= 0) {
      shared++;
      right.splice(at, 1);
    }
  }
  return total ? (2 * shared) / total : 0;
}

export type Ranked = {
  candidates: SearchResult[];
  /** The best candidate is a safe default: same name, known to TMDB, and nothing else close. */
  confident: boolean;
  /** Candidates too close to the best to choose between by name alone. */
  rivals: number;
};

export function rank(entry: Entry, results: SearchResult[]): Ranked {
  const wanted = normalise(entry.title);
  const scored = results
    .map((result) => {
      const names = [normalise(result.name), normalise(result.originalName)];
      const name = Math.max(
        ...names.map((n) => similarity(wanted, n)),
        // "The Drover's Wife" for "The Drover's Wife: The Legend of Molly Johnson".
        wanted.length > 3 && names.some((n) => n.startsWith(`${wanted} `)) ? 0.9 : 0,
      );
      const accents = [result.name, result.originalName].some((n) => n.toLowerCase() === entry.title.toLowerCase()) ? 0.03 : 0;
      const known = Math.min(Math.log10(result.votes + 1), 4) / 20 + Math.min(result.popularity, 30) / 300;
      return { result, name, score: name + accents + known + (result.kind === entry.kind ? 0.15 : 0) };
    })
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  const rivals = best ? scored.slice(1).filter((s) => s.name >= 0.9 && best.score - s.score < 0.12).length : 0;
  return {
    candidates: scored.slice(0, 6).map((s) => s.result),
    confident: !!best && best.name >= 0.97 && best.result.votes >= 10 && rivals === 0 && (!entry.kind || entry.kind === best.result.kind),
    rivals,
  };
}

/** TMDB lists resold and ad-supported plans separately; people think of them as one service. Null if resold. */
function serviceName(raw: string): string | null {
  if (/ (amazon|apple tv) channel$/i.test(raw)) return null;
  return raw
    .replace(/ (basic |standard )?with ads$/i, "")
    .replace(/ premium$/i, "")
    .replace(/^Disney Plus$/, "Disney+")
    .replace(/^Paramount Plus$/, "Paramount+")
    .replace(/^Amazon Prime Video$/, "Prime Video");
}

export function serviceNames(services: Service[]): string[] {
  return [...new Set(services.flatMap((s) => serviceName(s.name) ?? []))];
}

/** Logo paths by the names above, preferring the main plan's logo over an ad-supported one's. */
export function serviceLogos(infos: ServiceInfo[]): Map<string, string> {
  const logos = new Map<string, string>();
  // The main plan always has the shortest name.
  for (const { name, logoPath } of [...infos].sort((a, b) => a.name.length - b.name.length)) {
    const shown = serviceName(name);
    if (shown && !logos.has(shown)) logos.set(shown, logoPath);
  }
  return logos;
}

/** True if a note like "Disney +" or "SBS" names one of these services. */
export function hintNamesService(hint: string, services: Service[]): boolean {
  const squash = (s: string) => s.toLowerCase().replace(/plus/g, "+").replace(/[^a-z0-9]/g, "");
  const words = hint.split(/[,/]/).map(squash).filter((w) => w.length >= 3);
  return serviceNames(services).some((name) => words.some((w) => squash(name).includes(w)));
}

export function formatLength(kind: Kind, minutes: number | null): string | null {
  if (!minutes) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (kind === "tv") return `${minutes} min episodes`;
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ");
}

const SERVICE_HINT =
  /^(netflix|disney ?\+?|(amazon )?prime( video)?|sbs|abc|iview|stan|binge|(hbo ?)?max|apple( ?tv)?\+?|paramount ?\+?|britbox|foxtel|7|7plus|9now|10)$/i;

/** The part of a hint worth keeping as a note. Service names are dropped: the app shows live ones. */
export function noteFromHint(hint: string): string | undefined {
  const kept = hint.split(",").map((part) => part.trim()).filter((part) => part && !SERVICE_HINT.test(part));
  return kept.join(", ") || undefined;
}

/** Runs work over items a few at a time. */
export async function eachLimit<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) await work(next);
    }),
  );
}
