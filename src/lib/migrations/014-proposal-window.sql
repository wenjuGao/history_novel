-- REQ-067：未完结作品的剧情提案只依据「本段」已采用事件，本表保存该段的起止年份与作者自定义录入。
-- 年份存天文纪年（公元前为负、无零年），与 plot_events / project_scope 一致，展示层再换算历史纪年。
-- 两列同时为空表示不设区间，提案、章纲与正文照旧使用全部已采用事件；brief 只作为生成提案时的方向输入。
CREATE TABLE IF NOT EXISTS proposal_window (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  start_year INTEGER,
  end_year INTEGER,
  brief TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  CHECK ((start_year IS NULL AND end_year IS NULL) OR (start_year IS NOT NULL AND end_year IS NOT NULL AND start_year <= end_year))
);
