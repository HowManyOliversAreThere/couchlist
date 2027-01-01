-- The shared custom order, lowest first. New titles go to the top.
ALTER TABLE list_items ADD COLUMN position REAL NOT NULL DEFAULT 0;
UPDATE list_items SET position = -rowid;

-- JSON array of the service names this list's members currently have, e.g. ["Netflix","Disney+"].
ALTER TABLE lists ADD COLUMN services TEXT NOT NULL DEFAULT '[]';
