import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isAllowedEmail } from "../src/worker/auth";
import { acceptInvite } from "../src/worker/invites";

const ORIGIN = "https://couchlist.test";

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: never }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.batch(["lists", "user", "verification"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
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
