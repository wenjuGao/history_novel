CREATE TABLE IF NOT EXISTS chapter_audio (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  chapter_title TEXT NOT NULL DEFAULT '',
  chapter_number INTEGER NOT NULL DEFAULT 0,
  source_hash TEXT NOT NULL,
  run_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed', 'stopped')),
  total_segments INTEGER NOT NULL DEFAULT 0,
  done_segments INTEGER NOT NULL DEFAULT 0,
  model TEXT NOT NULL DEFAULT '',
  voice TEXT NOT NULL DEFAULT '',
  file_path TEXT,
  format TEXT,
  bytes INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, chapter_id)
);

CREATE INDEX IF NOT EXISTS chapter_audio_project ON chapter_audio(project_id, updated_at);

CREATE TABLE IF NOT EXISTS chapter_audio_segments (
  project_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  text TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'done')),
  file_path TEXT,
  bytes INTEGER,
  error TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, chapter_id, position),
  FOREIGN KEY (project_id, chapter_id) REFERENCES chapter_audio(project_id, chapter_id) ON DELETE CASCADE
);
