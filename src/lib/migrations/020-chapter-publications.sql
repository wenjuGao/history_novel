-- 投稿发布辅助：AIGC 自检结果按「章节 × 正文哈希」留存，正文改动后原检测自动失效；
-- 发布状态按「章节 × 平台」记录，并绑定确认发布时的正文哈希，供发布视图回显版本是否一致。
CREATE TABLE IF NOT EXISTS chapter_detections (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  suspected REAL NOT NULL DEFAULT 0,
  passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
  threshold REAL NOT NULL DEFAULT 60,
  risk_level TEXT NOT NULL DEFAULT 'unknown',
  request_id TEXT,
  raw_json TEXT NOT NULL DEFAULT '{}',
  detected_at TEXT NOT NULL,
  PRIMARY KEY (project_id, chapter_id, content_hash)
);

CREATE INDEX IF NOT EXISTS chapter_detections_chapter_idx
  ON chapter_detections (project_id, chapter_id, detected_at);

CREATE TABLE IF NOT EXISTS chapter_publications (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  chapter_title TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL,
  detection_hash TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, chapter_id, platform)
);

CREATE INDEX IF NOT EXISTS chapter_publications_platform_idx
  ON chapter_publications (project_id, platform);
