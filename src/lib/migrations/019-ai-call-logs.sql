CREATE TABLE IF NOT EXISTS ai_call_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  detail TEXT,
  model TEXT NOT NULL,
  parameters_json TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  duration_ms INTEGER,
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'incomplete', 'failed')),
  request_id TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  error_summary TEXT
);

CREATE INDEX IF NOT EXISTS ai_call_logs_project ON ai_call_logs(project_id, id);
CREATE INDEX IF NOT EXISTS ai_call_logs_purpose ON ai_call_logs(purpose, id);
