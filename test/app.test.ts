import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isAllowedEmail } from "../src/worker/auth";
import { acceptInvite } from "../src/worker/invites";
import { refreshStalest } from "../src/worker/refresh";

const ORIGIN = "https://couchlist.test";

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: never }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.batch(["lists", "titles", "user", "verification"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});

afterEach(() => vi.restoreAllMocks());

/** Minimal browser: keeps cookies, sends Origin, never follows redirects. */
class Browser {
  cookies = new Map<string, string>();

  async fetch(path: string, method = "GET", body?: unknown, origin: string | null = ORIGIN) {
    const headers = new Headers({ cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") });
    if (origin) headers.set("Origin", origin);
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const res = await SELF.fetch(new URL(path, ORIGIN), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
    for (const cookie of res.headers.getSetCookie()) {
      const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/)!;
      if (/max-age=0/i.test(cookie)) this.cookies.delete(name!);
      else this.cookies.set(name!, value!);
    }
    return res;
  }

  async json(path: string, method = "GET", body?: unknown): Promise<any> {
    return (await this.fetch(path, method, body)).json();
  }

  /** Runs the whole OAuth flow with only Google's token endpoint faked. Returns the final redirect. */
  async signIn(email: string, { verified = true } = {}) {
    const { url } = await this.json("/api/auth/sign-in/social", "POST", { provider: "google", callbackURL: "/done" });
    const google = new URL(url);
    expect(google.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback/google`);

    const b64 = (v: unknown) => btoa(JSON.stringify(v)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
    const claims = { sub: `google-${email}`, email, email_verified: verified, name: email.split("@")[0] };
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const target = input instanceof Request ? input.url : String(input);
      if (target !== "https://oauth2.googleapis.com/token") throw new Error(`unexpected fetch: ${target}`);
      return Response.json({
        access_token: "at",
        token_type: "Bearer",
        expires_in: 3600,
        id_token: `${b64({ alg: "RS256" })}.${b64(claims)}.sig`,
      });
    });
    const res = await this.fetch(`/api/auth/callback/google?code=abc&state=${google.searchParams.get("state")}`);
    spy.mockRestore();
    return res.headers.get("location");
  }
}

async function ownerWithList() {
  const owner = new Browser();
  await owner.signIn("owner@example.com");
  const { id } = await owner.json("/api/lists", "POST", { name: "Ours" });
  return { owner, id: id as string };
}

const tokenFrom = (url: string) => url.split("/invite/")[1]!;

async function invitePath(browser: Browser, listId: string) {
  const { url } = await browser.json(`/api/lists/${listId}/invites`, "POST");
  return `/api/invites/${tokenFrom(url)}`;
}

describe("sign-up gate", () => {
  it("matches the allowlist case-insensitively, and never treats an empty list as open", () => {
    expect(isAllowedEmail("a@x.com, B@x.com", "b@X.com")).toBe(true);
    expect(isAllowedEmail("a@x.com", "c@x.com")).toBe(false);
    expect(isAllowedEmail("", "c@x.com")).toBe(false);
    expect(isAllowedEmail("*", "c@x.com")).toBe(true);
  });

  it("lets an allowlisted Google account in, and back in again", async () => {
    const b = new Browser();
    expect(await b.signIn("owner@example.com")).toBe("/done");
    expect(await b.json("/api/lists")).toEqual([]);
    expect(await new Browser().signIn("owner@example.com")).toBe("/done");
  });

  it("rejects strangers, unverified emails and made-up invite cookies", async () => {
    const stranger = new Browser();
    expect(await stranger.signIn("stranger@example.com")).toContain("error=signup_not_allowed");
    expect((await stranger.fetch("/api/lists")).status).toBe(401);

    expect(await new Browser().signIn("owner@example.com", { verified: false })).toContain("error=email_not_verified");

    const forger = new Browser();
    forger.cookies.set("couchlist_invite", "made-up");
    expect(await forger.signIn("forger@example.com")).toContain("error=signup_not_allowed");

    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM user").first())!.n).toBe(0);
  });
});

describe("welcome", () => {
  it("is due for a new person until they have seen it", async () => {
    const b = new Browser();
    await b.signIn("owner@example.com");
    expect((await b.json("/api/auth/get-session")).user.welcomed).toBe(false);
    expect((await b.fetch("/api/auth/update-user", "POST", { welcomed: true })).status).toBe(200);
    const again = new Browser();
    await again.signIn("owner@example.com");
    expect((await again.json("/api/auth/get-session")).user.welcomed).toBe(true);
  });
});

describe("invites", () => {
  it("takes a new person from link to admin of the list", async () => {
    const { owner, id } = await ownerWithList();
    const path = await invitePath(owner, id);

    const guest = new Browser();
    expect(await guest.json(path)).toEqual({ listName: "Ours", invitedBy: "owner" });
    expect((await guest.fetch(`${path}/accept`, "POST")).status).toBe(401);
    expect(await guest.signIn("guest@example.com")).toBe("/done");
    expect(await guest.json(`${path}/accept`, "POST")).toEqual({ listId: id });

    const list = await guest.json(`/api/lists/${id}`);
    expect(list).toMatchObject({ name: "Ours", country: "AU", role: "admin", invites: [] });
    expect(list.members.map((m: any) => m.role)).toEqual(["owner", "admin"]);
    expect((await guest.fetch(`/api/lists/${id}/invites`, "POST")).status).toBe(201);
  });

  it("works once only, even when two people race", async () => {
    const { owner, id } = await ownerWithList();
    await new Browser().signIn("second@example.com");
    const { url } = await owner.json(`/api/lists/${id}/invites`, "POST");
    await env.DB.prepare(
      "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('racer','r','r@example.com',1,'2026-01-01','2026-01-01')",
    ).run();
    const second = (await env.DB.prepare("SELECT id FROM user WHERE email = 'second@example.com'").first<{ id: string }>())!;
    const results = await Promise.all([
      acceptInvite(env.DB, tokenFrom(url), "racer"),
      acceptInvite(env.DB, tokenFrom(url), second.id),
    ]);
    expect(results.filter(Boolean)).toEqual([id]);
    expect((await owner.json(`/api/lists/${id}`)).members).toHaveLength(2);
    expect((await owner.fetch(`/api/invites/${tokenFrom(url)}`)).status).toBe(404);
  });

  it("is not used up by an existing member opening it", async () => {
    const { owner, id } = await ownerWithList();
    const path = await invitePath(owner, id);
    expect(await owner.json(`${path}/accept`, "POST")).toEqual({ listId: id });
    expect((await owner.fetch(path)).status).toBe(200);
    expect((await owner.json(`/api/lists/${id}`)).role).toBe("owner");
  });

  it("stops working once expired or revoked", async () => {
    const { owner, id } = await ownerWithList();
    const expired = await invitePath(owner, id);
    await env.DB.prepare("UPDATE list_invites SET expires_at = 1").run();
    expect((await owner.fetch(expired)).status).toBe(404);

    const revoked = await invitePath(owner, id);
    const [pending] = (await owner.json(`/api/lists/${id}`)).invites;
    await owner.fetch(`/api/lists/${id}/invites/${pending.id}`, "DELETE");
    expect((await owner.fetch(revoked)).status).toBe(404);
  });

  it("stores only a hash of the link", async () => {
    const { owner, id } = await ownerWithList();
    const token = (await invitePath(owner, id)).split("/").pop()!;
    const rows = await env.DB.prepare("SELECT * FROM list_invites").all();
    expect(JSON.stringify(rows.results)).not.toContain(token);
  });
});

describe("list access", () => {
  async function withAdmin() {
    const { owner, id } = await ownerWithList();
    const admin = new Browser();
    await admin.signIn("second@example.com");
    const used = await invitePath(owner, id);
    await admin.fetch(`${used}/accept`, "POST");
    const adminId = (await owner.json(`/api/lists/${id}`)).members[1].id as string;
    return { owner, admin, id, adminId, used };
  }

  it("hides lists from everyone who is not a member", async () => {
    const { id } = await ownerWithList();
    const other = new Browser();
    await other.signIn("second@example.com");
    for (const [method, path] of [
      ["GET", ""],
      ["PATCH", ""],
      ["DELETE", ""],
      ["POST", "/invites"],
      ["DELETE", "/invites/x"],
      ["DELETE", "/members/x"],
    ] as const) {
      expect((await other.fetch(`/api/lists/${id}${path}`, method)).status, `${method} ${path}`).toBe(404);
    }
    expect(await other.json("/api/lists")).toEqual([]);
  });

  it("limits admins: rename yes, delete list or remove the owner no", async () => {
    const { owner, admin, id } = await withAdmin();
    const ownerId = (await owner.json(`/api/lists/${id}`)).members[0].id;
    expect((await admin.fetch(`/api/lists/${id}`, "PATCH", { name: "  New  " })).status).toBe(204);
    expect((await owner.json(`/api/lists/${id}`)).name).toBe("New");
    expect((await admin.fetch(`/api/lists/${id}`, "DELETE")).status).toBe(403);
    expect((await admin.fetch(`/api/lists/${id}/members/${ownerId}`, "DELETE")).status).toBe(403);
    expect((await owner.fetch(`/api/lists/${id}/members/${ownerId}`, "DELETE")).status).toBe(409);
  });

  it("locks a removed member out, including via old links", async () => {
    const { owner, admin, id, adminId, used } = await withAdmin();
    const theirs = await invitePath(admin, id);
    expect((await owner.fetch(`/api/lists/${id}/members/${adminId}`, "DELETE")).status).toBe(204);
    expect((await admin.fetch(`/api/lists/${id}`)).status).toBe(404);
    expect((await admin.fetch(`${theirs}/accept`, "POST")).status).toBe(404);
    expect((await admin.fetch(`${used}/accept`, "POST")).status).toBe(404);
  });

  it("deletes members and invites with the list", async () => {
    const { owner, id } = await withAdmin();
    await invitePath(owner, id);
    expect((await owner.fetch(`/api/lists/${id}`, "DELETE")).status).toBe(204);
    for (const t of ["list_members", "list_invites"]) {
      expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first())!.n).toBe(0);
    }
  });

  it("rejects bad names and cross-site writes", async () => {
    const { owner } = await ownerWithList();
    for (const body of [{}, { name: " " }, { name: 5 }, { name: "x".repeat(81) }, null]) {
      expect((await owner.fetch("/api/lists", "POST", body)).status).toBe(400);
    }
    for (const origin of ["https://evil.test", null]) {
      expect((await owner.fetch("/api/lists", "POST", { name: "x" }, origin)).status).toBe(403);
    }
  });
});

describe("items", () => {
  /** Fakes TMDB by path and records what was requested. */
  function fakeTmdb(routes: Record<string, unknown>) {
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      expect(url.origin).toBe("https://api.themoviedb.org");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-tmdb-token");
      const path = url.pathname.slice(2);
      calls.push(path);
      return path in routes ? Response.json(routes[path]) : new Response("{}", { status: 404 });
    });
    return calls;
  }

  const netflix = { provider_id: 8, provider_name: "Netflix" };
  const iview = { provider_id: 9, provider_name: "ABC iview" };
  const show = {
    id: 5,
    name: "A Show",
    first_air_date: "2020-02-01",
    poster_path: "/p.jpg",
    overview: "Things happen.",
    vote_count: 10,
    vote_average: 7.5,
    episode_run_time: [],
    seasons: [
      { season_number: 0, episode_count: 3 },
      { season_number: 1, episode_count: 2 },
      { season_number: 2, episode_count: 1 },
    ],
    "watch/providers": { results: { AU: { flatrate: [netflix], ads: [netflix, iview], rent: [iview] }, US: { rent: [netflix] } } },
  };
  const routes = {
    "/tv/5": show,
    "/tv/5/season/1": { episodes: [{ runtime: 20 }, { runtime: 31 }] },
    "/tv/5/season/2": { episodes: [{ runtime: 40 }, { runtime: null }] },
  };

  it("adds a show with its average episode length and local services, once", async () => {
    const { owner, id } = await ownerWithList();
    const calls = fakeTmdb(routes);
    expect((await owner.fetch(`/api/lists/${id}/items`, "POST", { kind: "tv", tmdbId: 5, note: " nice " })).status).toBe(201);
    expect(calls).not.toContain("/tv/5/season/0");
    const again = await owner.fetch(`/api/lists/${id}/items`, "POST", { kind: "tv", tmdbId: 5 });
    expect(await again.json()).toEqual({ added: false });
    expect(calls).toHaveLength(3);

    const items = await owner.json(`/api/lists/${id}/items`);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "tv", name: "A Show", note: "nice", addedBy: "owner", watchedAt: null });
    expect(items[0].title).toMatchObject({
      tmdbId: 5,
      year: 2020,
      runtime: 30,
      rating: 7.5,
      services: [
        { id: 8, name: "Netflix", free: false },
        { id: 9, name: "ABC iview", free: true },
      ],
    });
  });

  it("keeps plain entries, ignoring repeats that differ only in case", async () => {
    const { owner, id } = await ownerWithList();
    for (const name of ["Mystery Film", "mystery film "]) {
      await owner.fetch(`/api/lists/${id}/items`, "POST", { kind: "movie", name });
    }
    const items = await owner.json(`/api/lists/${id}/items`);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: "Mystery Film", title: null });
  });

  it("marks as watched, edits the note and removes", async () => {
    const { owner, id } = await ownerWithList();
    await owner.fetch(`/api/lists/${id}/items`, "POST", { kind: "movie", name: "X" });
    const first = async () => (await owner.json(`/api/lists/${id}/items`))[0];
    const path = `/api/lists/${id}/items/${(await first()).id}`;
    expect((await owner.fetch(path, "PATCH", { watched: true })).status).toBe(204);
    expect((await first()).watchedAt).toBeGreaterThan(0);
    await owner.fetch(path, "PATCH", { watched: false });
    expect((await first()).watchedAt).toBeNull();
    expect((await owner.fetch(path, "PATCH", { watched: "yes" })).status).toBe(400);
    await owner.fetch(path, "PATCH", { note: " Good on a plane " });
    expect(await first()).toMatchObject({ note: "Good on a plane", watchedAt: null });
    await owner.fetch(path, "PATCH", { note: "" });
    expect((await first()).note).toBeNull();
    expect((await owner.fetch(path, "DELETE")).status).toBe(204);
    expect(await first()).toBeUndefined();
  });

  it("lists the country's services with logos, once each", async () => {
    const { owner, id } = await ownerWithList();
    const provider = (provider_name: string, logo_path: string | null) => ({ provider_name, logo_path });
    fakeTmdb({
      "/watch/providers/movie": { results: [provider("Netflix", "/n.jpg"), provider("Odd", null)] },
      "/watch/providers/tv": { results: [provider("Netflix", "/n.jpg"), provider("Stan", "/s.jpg")] },
    });
    expect(await owner.json(`/api/lists/${id}/services`)).toEqual([
      { name: "Netflix", logoPath: "/n.jpg" },
      { name: "Stan", logoPath: "/s.jpg" },
    ]);
  });

  it("searches movies and shows together", async () => {
    const { owner, id } = await ownerWithList();
    fakeTmdb({
      "/search/movie": { results: [{ id: 1, title: "M", original_title: "Em", release_date: "", poster_path: null }] },
      "/search/tv": { results: [{ id: 2, name: "T", first_air_date: "1999-01-01", poster_path: "/t.jpg", vote_count: 3 }] },
    });
    expect(await owner.json(`/api/lists/${id}/search?q=m`)).toMatchObject([
      { kind: "movie", tmdbId: 1, name: "M", originalName: "Em", year: null },
      { kind: "tv", tmdbId: 2, name: "T", originalName: "T", year: 1999, votes: 3 },
    ]);
  });

  it("rejects bad input and reports TMDB problems", async () => {
    const { owner, id } = await ownerWithList();
    fakeTmdb({});
    for (const body of [null, {}, { kind: "book", name: "x" }, { kind: "tv" }, { kind: "tv", tmdbId: "5" }, { kind: "tv", tmdbId: -1 }]) {
      expect((await owner.fetch(`/api/lists/${id}/items`, "POST", body)).status).toBe(400);
    }
    expect((await owner.fetch(`/api/lists/${id}/items`, "POST", { kind: "tv", tmdbId: 404 })).status).toBe(404);
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 500 }));
    expect((await owner.fetch(`/api/lists/${id}/search?q=x`)).status).toBe(502);
  });

  it("is closed to non-members, and one list cannot touch another's items", async () => {
    const { owner, id } = await ownerWithList();
    await owner.fetch(`/api/lists/${id}/items`, "POST", { kind: "movie", name: "X" });
    const [item] = await owner.json(`/api/lists/${id}/items`);
    const other = new Browser();
    await other.signIn("second@example.com");
    const theirs = (await other.json("/api/lists", "POST", { name: "Theirs" })).id;
    for (const [method, path] of [
      ["GET", "items"],
      ["POST", "items"],
      ["GET", "search?q=x"],
      ["GET", "titles/movie/1"],
      ["GET", "services"],
      ["DELETE", `items/${item.id}`],
    ] as const) {
      expect((await other.fetch(`/api/lists/${id}/${path}`, method)).status, `${method} ${path}`).toBe(404);
    }
    expect((await other.fetch(`/api/lists/${theirs}/items/${item.id}`, "PATCH", { watched: true })).status).toBe(404);
    await other.fetch(`/api/lists/${theirs}/items/${item.id}`, "DELETE");
    expect(await owner.json(`/api/lists/${id}/items`)).toHaveLength(1);
  });

  it("keeps a shared order, with new titles on top", async () => {
    const { owner, id } = await ownerWithList();
    const order = async () => (await owner.json(`/api/lists/${id}/items`)).map((i: any) => i.name);
    for (const name of ["A", "B", "C"]) await owner.fetch(`/api/lists/${id}/items`, "POST", { kind: "movie", name });
    expect(await order()).toEqual(["C", "B", "A"]);
    const [c, b] = await owner.json(`/api/lists/${id}/items`);
    await owner.fetch(`/api/lists/${id}/items/${c.id}`, "PATCH", { position: b.position + 0.5 });
    expect(await order()).toEqual(["B", "C", "A"]);
  });

  it("saves the list's services without touching its name", async () => {
    const { owner, id } = await ownerWithList();
    expect((await owner.fetch(`/api/lists/${id}`, "PATCH", { services: ["Netflix", "Disney+", "Netflix"] })).status).toBe(204);
    expect(await owner.json(`/api/lists/${id}`)).toMatchObject({ name: "Ours", services: ["Netflix", "Disney+"] });
    for (const services of ["Netflix", [1], [""], null]) {
      expect((await owner.fetch(`/api/lists/${id}`, "PATCH", { services })).status).toBe(400);
    }
  });

  it("refreshes stale titles, skips fresh ones, survives deleted ones and clears leftovers", async () => {
    const { owner, id } = await ownerWithList();
    const day = 86_400_000;
    const insert = (title: string, age: number) =>
      env.DB.prepare(
        "INSERT INTO titles (id, kind, name, overview, services, refreshed_at) VALUES (?, 'tv', 'Old', '', '{}', ?)",
      ).bind(title, Date.now() - age);
    await env.DB.batch([insert("tv:5", 8 * day), insert("tv:6", 9 * day), insert("tv:7", 6 * day), insert("tv:8", 30 * day)]);
    for (const n of [5, 6, 7]) {
      await env.DB.prepare("INSERT INTO list_items (id, list_id, kind, title_id, added_at) VALUES (?, ?, 'tv', ?, 1)").bind(`i${n}`, id, `tv:${n}`).run();
    }
    const calls = fakeTmdb(routes);
    expect(await refreshStalest(env)).toBe(1);
    expect(calls).toEqual(["/tv/6", "/tv/5", "/tv/5/season/1", "/tv/5/season/2"]);
    const { results } = await env.DB.prepare("SELECT id, name FROM titles ORDER BY id").all();
    expect(results).toEqual([{ id: "tv:5", name: "A Show" }, { id: "tv:6", name: "Old" }, { id: "tv:7", name: "Old" }]);
    expect(await refreshStalest(env)).toBe(0);
    vi.restoreAllMocks();
    expect(await owner.json(`/api/lists/${id}/items`)).toHaveLength(3);
  });
});
