import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { App, Role } from "./app";
import { createAuth } from "./auth";
import { acceptInvite, findUsableInvite, hashToken, INVITE_COOKIE, INVITE_TTL_MS, newInviteToken } from "./invites";
import { items } from "./items";
import { refreshStalest } from "./refresh";

const app = new Hono<App>();

app.use("/api/*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

app.on(["GET", "POST"], "/api/auth/*", (c) => createAuth(c.env).handler(c.req.raw));

// CSRF: browsers always send Origin on these methods, so require it to be ours.
app.use("/api/*", async (c, next) => {
  if (!["GET", "HEAD"].includes(c.req.method) && c.req.header("Origin") !== new URL(c.env.APP_URL).origin) {
    return c.json({ error: "bad_origin" }, 403);
  }
  await next();
});

const requireUser = createMiddleware<App>(async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "unauthenticated" }, 401);
  c.set("user", session.user);
  await next();
});

// Non-members get a 404, so list IDs cannot be probed.
const requireMember = createMiddleware<App>(async (c, next) => {
  const row = await c.env.DB.prepare("SELECT role FROM list_members WHERE list_id = ? AND user_id = ?")
    .bind(c.req.param("listId"), c.get("user").id)
    .first<{ role: Role }>();
  if (!row) return c.json({ error: "not_found" }, 404);
  c.set("role", row.role);
  await next();
});

const readBody = async (req: { json(): Promise<unknown> }) =>
  ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

function readName(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  return name.length >= 1 && name.length <= 80 ? name : null;
}

function readServices(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 60) return null;
  return value.every((v) => typeof v === "string" && v.length >= 1 && v.length <= 80) ? [...new Set(value)] : null;
}

// --- Invites: viewing works signed out, accepting does not ---

app.get("/api/invites/:token", async (c) => {
  const token = c.req.param("token");
  const invite = await findUsableInvite(c.env.DB, token);
  if (!invite) return c.json({ error: "invite_invalid" }, 404);
  // Carries the invite through the Google redirect so a new user is allowed to sign up.
  setCookie(c, INVITE_COOKIE, token, {
    httpOnly: true,
    secure: c.env.APP_URL.startsWith("https:"),
    sameSite: "Lax",
    path: "/api",
    maxAge: 60 * 60,
  });
  return c.json({ listName: invite.listName, invitedBy: invite.invitedBy });
});

app.post("/api/invites/:token/accept", requireUser, async (c) => {
  const listId = await acceptInvite(c.env.DB, c.req.param("token"), c.get("user").id);
  deleteCookie(c, INVITE_COOKIE, { path: "/api" });
  return listId ? c.json({ listId }) : c.json({ error: "invite_invalid" }, 404);
});

// --- Lists ---

app.use("/api/lists", requireUser);
app.use("/api/lists/*", requireUser);
app.use("/api/lists/:listId", requireMember);
app.use("/api/lists/:listId/*", requireMember);

app.get("/api/lists", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT l.id, l.name, m.role,
            (SELECT COUNT(*) FROM list_members WHERE list_id = l.id) AS memberCount
       FROM list_members m JOIN lists l ON l.id = m.list_id
      WHERE m.user_id = ? ORDER BY l.created_at`,
  )
    .bind(c.get("user").id)
    .all();
  return c.json(results);
});

app.post("/api/lists", async (c) => {
  const name = readName((await readBody(c.req)).name);
  if (!name) return c.json({ error: "invalid_name" }, 400);
  const id = crypto.randomUUID();
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO lists (id, name, created_at) VALUES (?, ?, ?)").bind(id, name, now),
    c.env.DB.prepare("INSERT INTO list_members (list_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").bind(
      id,
      c.get("user").id,
      now,
    ),
  ]);
  return c.json({ id }, 201);
});

app.get("/api/lists/:listId", async (c) => {
  const id = c.req.param("listId");
  const [list, members, invites] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare("SELECT id, name, country, services FROM lists WHERE id = ?").bind(id),
    c.env.DB.prepare(
      `SELECT u.id, u.name, u.email, m.role FROM list_members m JOIN user u ON u.id = m.user_id
        WHERE m.list_id = ? ORDER BY m.joined_at`,
    ).bind(id),
    c.env.DB.prepare(
      `SELECT i.id, u.name AS invitedBy, i.expires_at AS expiresAt
         FROM list_invites i JOIN user u ON u.id = i.created_by
        WHERE i.list_id = ? AND i.accepted_at IS NULL AND i.expires_at > ? ORDER BY i.created_at`,
    ).bind(id, Date.now()),
  ]);
  const { services, ...rest } = list!.results[0]!;
  return c.json({ ...rest, services: JSON.parse(String(services)), role: c.get("role"), members: members!.results, invites: invites!.results });
});

// Body: { name?, services? }.
app.patch("/api/lists/:listId", async (c) => {
  const body = await readBody(c.req);
  const name = body.name === undefined ? undefined : readName(body.name);
  const services = body.services === undefined ? undefined : readServices(body.services);
  if (name === null) return c.json({ error: "invalid_name" }, 400);
  if (services === null || (name === undefined && services === undefined)) return c.json({ error: "invalid_list" }, 400);
  await c.env.DB.prepare("UPDATE lists SET name = COALESCE(?, name), services = COALESCE(?, services) WHERE id = ?")
    .bind(name ?? null, services ? JSON.stringify(services) : null, c.req.param("listId"))
    .run();
  return c.body(null, 204);
});

app.delete("/api/lists/:listId", async (c) => {
  if (c.get("role") !== "owner") return c.json({ error: "owner_only" }, 403);
  await c.env.DB.prepare("DELETE FROM lists WHERE id = ?").bind(c.req.param("listId")).run();
  return c.body(null, 204);
});

// The owner can remove anyone else; an admin can only remove themselves (leave).
app.delete("/api/lists/:listId/members/:userId", async (c) => {
  const { listId, userId } = c.req.param();
  const isSelf = userId === c.get("user").id;
  const isOwner = c.get("role") === "owner";
  if (isSelf && isOwner) return c.json({ error: "owner_cannot_leave" }, 409);
  if (!isSelf && !isOwner) return c.json({ error: "owner_only" }, 403);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM list_members WHERE list_id = ? AND user_id = ?").bind(listId, userId),
    // Otherwise a removed member could walk back in with a link they made earlier.
    c.env.DB.prepare("DELETE FROM list_invites WHERE list_id = ? AND created_by = ? AND accepted_at IS NULL").bind(
      listId,
      userId,
    ),
  ]);
  return c.body(null, 204);
});

app.post("/api/lists/:listId/invites", async (c) => {
  const token = newInviteToken();
  const now = Date.now();
  const expiresAt = now + INVITE_TTL_MS;
  await c.env.DB.prepare(
    "INSERT INTO list_invites (id, list_id, token_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), c.req.param("listId"), await hashToken(token), c.get("user").id, now, expiresAt)
    .run();
  return c.json({ url: `${new URL(c.env.APP_URL).origin}/invite/${token}`, expiresAt }, 201);
});

app.delete("/api/lists/:listId/invites/:inviteId", async (c) => {
  await c.env.DB.prepare("DELETE FROM list_invites WHERE id = ? AND list_id = ? AND accepted_at IS NULL")
    .bind(c.req.param("inviteId"), c.req.param("listId"))
    .run();
  return c.body(null, 204);
});

app.route("/api/lists/:listId", items);

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

export default {
  fetch: app.fetch,
  async scheduled(_controller, env) {
    console.log(`Refreshed ${await refreshStalest(env)} titles`);
  },
} satisfies ExportedHandler<Env>;
