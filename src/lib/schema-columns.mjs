// CLI 脚本与 Next 服务共用同一份列补丁，避免两边的表形状各自漂移。
// 新列一律写在这里（以及 006 之类的建表语句），不要再在各处散落 ALTER TABLE。

export const addedColumns = {
	// 作品状态：'serializing'（未完结，可按起止分段选事件）/ 'completed'（完结，提案区间锁定）。
	// ALTER TABLE 补不了 CHECK，取值一律由 lib/projects.ts 的 setProjectStatus 把关。
	projects: {
		status: "TEXT NOT NULL DEFAULT 'serializing'",
		book_title: 'TEXT',
	},
	story_plan_approvals: {
		billing_mode: "TEXT NOT NULL DEFAULT 'pay-as-you-go'",
		model_id: "TEXT NOT NULL DEFAULT 'qwen3.8-max'",
		token_budget: 'INTEGER',
		evidence_confirmed: 'INTEGER NOT NULL DEFAULT 0',
	},
	chapter_generation_attempts: {
		billing_mode: "TEXT NOT NULL DEFAULT 'pay-as-you-go'",
		reserved_tokens: 'INTEGER NOT NULL DEFAULT 0',
		content: "TEXT NOT NULL DEFAULT ''",
		estimated_cost_cny: 'REAL NOT NULL DEFAULT 0',
		initiator: "TEXT NOT NULL DEFAULT 'manual'",
	},
	chapter_drafts: {
		active_attempt_id: 'TEXT',
		meta_json: 'TEXT',
		raw_output: 'TEXT',
		needs_review: 'INTEGER NOT NULL DEFAULT 0',
		review_reason: 'TEXT',
		auto_continuations: 'INTEGER NOT NULL DEFAULT 0',
	},
	corpus_entry: {
		// 文言记事的简体白话译文（scripts/translate-corpus-modern.mjs 离线写入）；空串表示尚未转译，原文列不动。
		text_modern: "TEXT NOT NULL DEFAULT ''",
		modern_model: "TEXT NOT NULL DEFAULT ''",
		modern_at: "TEXT NOT NULL DEFAULT ''",
	},
	documents: { corpus_ref: 'TEXT' },
	// 生成该提案时作者录入的方向（REQ-067）；留档以便回看「当初是按什么要求写的」。
	plot_proposals: { brief: "TEXT NOT NULL DEFAULT ''" },
	characters: {
		review_status: "TEXT NOT NULL DEFAULT 'confirmed'",
		// 性格与精神风貌由事件所带出的品性线索生成，profile_source 记录是人工写的还是模型写的待核稿。
		personality: "TEXT NOT NULL DEFAULT ''",
		temperament: "TEXT NOT NULL DEFAULT ''",
		profile_source: "TEXT NOT NULL DEFAULT ''",
	},
	historical_relations: { review_status: "TEXT NOT NULL DEFAULT 'confirmed'" },
	plot_events: {
		needs_review: 'INTEGER NOT NULL DEFAULT 0',
		verified_at: 'TEXT',
		// 该事件体现的人物性格与精神风貌（含史料线索句），不是人物之间的对抗关系。
		reveal: "TEXT NOT NULL DEFAULT ''",
		// 采用时定位到的品性线索，原文可核对：类别／命中词／所在句片段。
		reveal_cues: "TEXT NOT NULL DEFAULT '[]'",
	},
	reference_novel: { volume_order: 'INTEGER NOT NULL DEFAULT 0' },
}

export function applyAddedColumns(database) {
	for (const [table, columns] of Object.entries(addedColumns)) {
		const existing = database.pragma(`table_info(${table})`)
		for (const [name, definition] of Object.entries(columns)) {
			if (!existing.some((column) => column.name === name)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`)
		}
	}
}
