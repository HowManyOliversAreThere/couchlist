-- TMDB metadata, shared by every list. TMDB allows caching for at most six months.
CREATE TABLE titles (
  -- "movie:123" or "tv:123": TMDB numbers movies and shows separately.
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('movie', 'tv')),
  name TEXT NOT NULL,
  year INTEGER,
  overview TEXT NOT NULL,
  poster_path TEXT,
  -- Minutes: the film's length, or the average episode length excluding specials.
  runtime INTEGER,
  rating REAL,
  -- JSON: { "AU": [{ "id": 8, "name": "Netflix", "free": false }] }
  services TEXT NOT NULL,
  refreshed_at INTEGER NOT NULL
);

CREATE INDEX titles_refreshed ON titles (refreshed_at);

CREATE TABLE list_items (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL REFERENCES lists (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('movie', 'tv')),
  -- NULL for a plain entry that isn't matched to TMDB; its name is then in plain_name.
  title_id TEXT REFERENCES titles (id),
  plain_name TEXT,
  note TEXT,
  added_by TEXT REFERENCES user (id) ON DELETE SET NULL,
  added_at INTEGER NOT NULL,
  watched_at INTEGER,
  CHECK ((title_id IS NULL) <> (plain_name IS NULL))
);

CREATE UNIQUE INDEX list_items_title ON list_items (list_id, title_id) WHERE title_id IS NOT NULL;
CREATE UNIQUE INDEX list_items_plain ON list_items (list_id, kind, plain_name COLLATE NOCASE) WHERE plain_name IS NOT NULL;
