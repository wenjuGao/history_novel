CREATE TABLE IF NOT EXISTS volume_plans (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  content TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS evidence_numbers (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  segment TEXT NOT NULL,
  event_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  PRIMARY KEY(project_id, segment, event_id),
  UNIQUE(project_id, segment, number)
);
