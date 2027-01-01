CREATE TABLE lists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- ISO 3166-1 country used for streaming availability.
  country TEXT NOT NULL DEFAULT 'AU',
  created_at INTEGER NOT NULL
);

CREATE TABLE list_members (
  list_id TEXT NOT NULL REFERENCES lists (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (list_id, user_id)
);

CREATE INDEX list_members_user ON list_members (user_id);

-- Accepting an invite always grants the admin role.
CREATE TABLE list_invites (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL REFERENCES lists (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  accepted_at INTEGER,
  accepted_by TEXT REFERENCES user (id) ON DELETE SET NULL,
  claim TEXT
);

CREATE INDEX list_invites_list ON list_invites (list_id);
