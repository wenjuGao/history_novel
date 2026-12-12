CREATE TABLE IF NOT EXISTS story_arc_revisions (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  brief TEXT NOT NULL,
  nodes_json TEXT NOT NULL,
  PRIMARY KEY (project_id, version)
);
