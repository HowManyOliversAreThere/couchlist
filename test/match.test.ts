import { describe, expect, it } from "vitest";
import { formatLength, hintNamesService, noteFromHint, parseNote, rank, serviceLogos, serviceNames } from "../src/app/match";
import type { Kind, SearchResult } from "../src/shared/types";

const result = (kind: Kind, name: string, votes = 500, popularity = 5): SearchResult => ({
  kind, name, votes, popularity, tmdbId: votes, originalName: name, year: 2020, posterPath: null,
});
const entry = (line: string, heading = "") => parseNote(`${heading}\n${line}`)[0]!;

describe("parseNote", () => {
  it("separates titles from services, comments and list markers", () => {
    const entries = parseNote(
      "Sinners (Max)\n\n**Creamerie\n[x] Hail, Caesar\nIntermezzo - Sally Rooney\nHacked / The Hack  (David Tennant)*\nSpider-Man\n3 Body problem ",
    );
    expect(entries.map((e) => [e.title, e.hint])).toEqual([
      ["Sinners", "Max"],
      ["Creamerie", ""],
      ["Hail, Caesar", ""],
      ["Intermezzo", "Sally Rooney"],
      ["Hacked / The Hack", "David Tennant"],
      ["Spider-Man", ""],
      ["3 Body problem", ""],
    ]);
  });

  it("uses headings, drops repeats within one, and sets books aside", () => {
    const entries = parseNote("Movies\nThe Gentlemen\nthe gentlemen\nTV shows:\nThe Gentlemen\nBooks\nHomegoing\n");
    expect(entries.map((e) => [e.title, e.kind, e.notScreen])).toEqual([
      ["The Gentlemen", "movie", false],
      ["The Gentlemen", "tv", false],
      ["Homegoing", null, true],
    ]);
    expect(entry("Project Hail Mary - book").notScreen).toBe(true);
  });
});

describe("rank", () => {
  it("is confident about one well-known title with that name", () => {
    expect(rank(entry("fight club"), [result("movie", "Fight Club", 9000), result("movie", "Fight Club Members", 5)])).toMatchObject({
      confident: true,
      rivals: 0,
    });
  });

  it("asks when names are shared, votes are few, or the kind is wrong", () => {
    expect(rank(entry("Thelma"), [result("movie", "Thelma", 900), result("movie", "Thelma", 800)])).toMatchObject({ confident: false, rivals: 1 });
    expect(rank(entry("Fwends"), [result("movie", "Fwends", 2)]).confident).toBe(false);
    expect(rank(entry("The Boyz", "TV"), [result("movie", "The Boyz", 50)]).confident).toBe(false);
  });

  it("uses the heading, accents and subtitles to order candidates", () => {
    const both = [result("movie", "The Gentlemen", 5000), result("tv", "The Gentlemen", 900)];
    expect(rank(entry("The gentlemen", "TV"), both).candidates[0]!.kind).toBe("tv");
    expect(rank(entry("Tinā"), [result("movie", "TINA", 40), result("movie", "Tinā", 40)]).candidates[0]!.name).toBe("Tinā");
    const wives = [result("movie", "The Drover's Wife", 1, 0), result("movie", "The Drover's Wife: The Legend of Molly Johnson", 90)];
    expect(rank(entry("The drovers wife"), wives).confident).toBe(false);
  });

  it("handles no results", () => {
    expect(rank(entry("zzz"), [])).toEqual({ candidates: [], confident: false, rivals: 0 });
  });
});

describe("display", () => {
  const services = ["Netflix", "Netflix Standard with Ads", "Disney Plus", "MUBI Amazon Channel", "ABC iview"].map((name, id) => ({ id, name, free: false }));
  it("merges service variants and matches them to notes", () => {
    expect(serviceNames(services)).toEqual(["Netflix", "Disney+", "ABC iview"]);
    for (const hint of ["Disney +", "ABC,", "Aussie, netflix"]) expect(hintNamesService(hint, services)).toBe(true);
    for (const hint of ["", "Stan", "Japanese film"]) expect(hintNamesService(hint, services)).toBe(false);
  });
  it("picks one logo per service, from its main plan", () => {
    const infos = ["Netflix Standard with Ads", "Netflix", "Disney Plus", "Apple TV Amazon Channel"].map((name) => ({ name, logoPath: `/${name}` }));
    expect([...serviceLogos(infos)]).toEqual([["Netflix", "/Netflix"], ["Disney+", "/Disney Plus"]]);
  });
  it("keeps comments but not service names as notes", () => {
    const hints = ["Netflix", "Disney +", "ABC,", "HBO Max", "7", "Aussie, SBS", "interesting watch, but background movie", ""];
    expect(hints.map(noteFromHint)).toEqual([
      undefined, undefined, undefined, undefined, undefined, "Aussie", "interesting watch, but background movie", undefined,
    ]);
  });
  it("formats lengths", () => {
    expect([formatLength("movie", 102), formatLength("movie", 120), formatLength("movie", 45), formatLength("tv", 65), formatLength("tv", null)]).toEqual([
      "1h 42m", "2h", "45m", "65 min episodes", null,
    ]);
  });
});
