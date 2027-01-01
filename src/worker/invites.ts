export const INVITE_COOKIE = "couchlist_invite";
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 256 random bits, URL-safe. */
export function newInviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** Only the hash is stored, so a leaked database does not leak working invite links. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type UsableInvite = { id: string; listId: string; listName: string; invitedBy: string };

export async function findUsableInvite(db: D1Database, token: string): Promise<UsableInvite | null> {
  return db
    .prepare(
      `SELECT i.id, i.list_id AS listId, l.name AS listName, u.name AS invitedBy
         FROM list_invites i
         JOIN lists l ON l.id = i.list_id
         JOIN user u ON u.id = i.created_by
        WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > ?`,
    )
    .bind(await hashToken(token), Date.now())
    .first<UsableInvite>();
}

/**
 * Consumes an invite and adds the user to its list. Returns the list ID, or null if the
 * invite is not usable. Someone who is already a member does not use the invite up.
 */
export async function acceptInvite(db: D1Database, token: string, userId: string): Promise<string | null> {
  const invite = await findUsableInvite(db, token);
  if (!invite) return null;

  const member = await db
    .prepare("SELECT 1 FROM list_members WHERE list_id = ? AND user_id = ?")
    .bind(invite.listId, userId)
    .first();
  if (member) return invite.listId;

  // A D1 batch is one transaction. The insert only matches if this call's unique claim won,
  // so two people racing for the same link cannot both join.
  const claim = crypto.randomUUID();
  const now = Date.now();
  const [, joined] = await db.batch([
    db
      .prepare(
        `UPDATE list_invites SET accepted_at = ?, accepted_by = ?, claim = ?
          WHERE id = ? AND accepted_at IS NULL AND expires_at > ?`,
      )
      .bind(now, userId, claim, invite.id, now),
    db
      .prepare(
        `INSERT INTO list_members (list_id, user_id, role, joined_at)
         SELECT list_id, ?, 'admin', ? FROM list_invites WHERE id = ? AND claim = ?
         ON CONFLICT DO NOTHING`,
      )
      .bind(userId, now, invite.id, claim),
  ]);
  return joined?.meta.changes ? invite.listId : null;
}
