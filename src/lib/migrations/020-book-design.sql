CREATE TABLE IF NOT EXISTS book_title_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  candidates_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS book_title_rounds_project ON book_title_rounds(project_id, id DESC);

CREATE TABLE IF NOT EXISTS book_cover_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  image BLOB NOT NULL,
  selected INTEGER NOT NULL DEFAULT 0 CHECK (selected IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS book_cover_rounds_project ON book_cover_rounds(project_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS book_cover_one_selected ON book_cover_rounds(project_id) WHERE selected = 1;
