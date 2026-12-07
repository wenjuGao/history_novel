-- 史料语义检索：向量只做候选召回，证据仍由 source-text.ts 的 assertEvidenceInSource() 逐字核对。
-- 向量与 FTS5 都放在 workspace.sqlite 里，由 sqlite-vec 扩展提供 vec0 虚拟表（db.ts / scripts/lib/db.mjs 在迁移前加载）。

CREATE VIRTUAL TABLE IF NOT EXISTS corpus_entry_vec USING vec0(
	entry_key TEXT PRIMARY KEY,
	embedding float[1024],
	+book_id TEXT,
	+year INTEGER
);

-- trigram 让任意三字中文子串可命中；短于三字的查询由 lib/corpus-search-core.mjs 交给向量单路。
CREATE VIRTUAL TABLE IF NOT EXISTS corpus_entry_fts USING fts5(
	entry_key UNINDEXED,
	text,
	text_modern,
	tokenize = 'trigram'
);

-- 逐条记录已嵌入的记事，中断后重跑只补空行。
CREATE TABLE IF NOT EXISTS corpus_entry_vec_meta (
	entry_key TEXT PRIMARY KEY,
	provider TEXT NOT NULL,
	model TEXT NOT NULL,
	dim INTEGER NOT NULL,
	source_sha256 TEXT NOT NULL,
	chunk_rule TEXT NOT NULL,
	indexed_at TEXT NOT NULL
);

-- 索引版本：模型/维度/分块规则任一变化都整表重建，避免不同向量空间混在同一张表里。
CREATE TABLE IF NOT EXISTS corpus_embedding_state (
	kind TEXT PRIMARY KEY,
	source_sha256 TEXT NOT NULL DEFAULT '',
	provider TEXT NOT NULL DEFAULT '',
	model TEXT NOT NULL DEFAULT '',
	dim INTEGER NOT NULL DEFAULT 0,
	chunk_rule TEXT NOT NULL DEFAULT '',
	rows INTEGER NOT NULL DEFAULT 0,
	indexed_at TEXT NOT NULL DEFAULT ''
);
