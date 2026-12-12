CREATE TABLE IF NOT EXISTS project_style (
 project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,
 source TEXT NOT NULL,
 title TEXT NOT NULL,
 language TEXT NOT NULL,
 structure TEXT NOT NULL
);
