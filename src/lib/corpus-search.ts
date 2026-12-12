import 'server-only'

import OpenAI from 'openai'
import { logAiCall } from './ai-call-log.mjs'

import { db } from '@/lib/db'
import { embeddingConfiguration } from './embedding-config.mjs'
import { normalizeVector, rrfFuse, trigramQuery } from './corpus-search-core.mjs'

// 按题意找史料：向量与 FTS5 两路各取候选，用 RRF 融合成 entry_key 名次。
// 这里只返回候选，不改写史料；采用事件时仍由 assertEvidenceInSource() 逐字核对原文。

export type CorpusSearchHit = {
	entryKey: string
	score: number
	vectorRank: number | null
	ftsRank: number | null
}

export type CorpusSearchOptions = {
	bookIds?: string[]
	fromYear?: number
	toYear?: number
	limit?: number
	/** 单路召回条数，融合前各取这么多。 */
	k?: number
}

export function corpusSearchReady(): boolean {
	const row = db.prepare("SELECT rows FROM corpus_embedding_state WHERE kind = 'corpus_entry'").get() as { rows: number } | undefined
	return Boolean(row && row.rows > 0)
}

function allowedKeys(keys: string[], options: CorpusSearchOptions): Set<string> {
	if (!keys.length) return new Set()
	if (!options.bookIds?.length && options.fromYear == null && options.toYear == null) return new Set(keys)
	const placeholders = keys.map(() => '?').join(',')
	const rows = db
		.prepare(`SELECT entry_key AS entryKey, book_id AS bookId, year_astronomical AS year FROM corpus_entry WHERE entry_key IN (${placeholders})`)
		.all(...keys) as Array<{ entryKey: string; bookId: string; year: number }>
	const books = options.bookIds?.length ? new Set(options.bookIds) : null
	return new Set(
		rows
			.filter(
				(row) =>
					(!books || books.has(row.bookId)) &&
					(options.fromYear == null || row.year >= options.fromYear) &&
					(options.toYear == null || row.year <= options.toYear),
			)
			.map((row) => row.entryKey),
	)
}

async function vectorCandidates(query: string, k: number): Promise<string[]> {
	// 查询向量必须与建索引时同一模型/维度；未配置独立 embedding Key 时退回 FTS5 单路。
	const state = db
		.prepare("SELECT model, dim FROM corpus_embedding_state WHERE kind = 'corpus_entry' AND rows > 0")
		.get() as { model: string; dim: number } | undefined
	const config = embeddingConfiguration()
	if (!state || !config) return []
	try {
		const client = new OpenAI({ apiKey: config.apiKey, baseURL: config.baseURL, maxRetries: 0, timeout: 30000 })
		const response = await logAiCall(db, { purpose: '史料向量检索', apiKey: config.apiKey }, {
			model: state.model,
			input: [query],
			dimensions: state.dim,
			encoding_format: 'float' as const,
		}, (params) => client.embeddings.create(params))
		const embedding = response.data[0]?.embedding
		if (!embedding) return []
		const vector = normalizeVector(embedding as number[], state.dim)
		const rows = db
			.prepare('SELECT entry_key AS entryKey FROM corpus_entry_vec WHERE embedding MATCH ? AND k = ? ORDER BY distance')
			.all(Buffer.from(vector.buffer), k) as Array<{ entryKey: string }>
		return rows.map((row) => row.entryKey)
	} catch {
		return []
	}
}

function ftsCandidates(query: string, k: number): string[] {
	const match = trigramQuery(query)
	if (!match) return []
	try {
		const rows = db
			.prepare('SELECT entry_key AS entryKey FROM corpus_entry_fts WHERE corpus_entry_fts MATCH ? ORDER BY bm25(corpus_entry_fts) LIMIT ?')
			.all(match, k) as Array<{ entryKey: string }>
		return rows.map((row) => row.entryKey)
	} catch {
		return []
	}
}

export async function searchCorpusEntries(query: string, options: CorpusSearchOptions = {}): Promise<CorpusSearchHit[]> {
	const cleaned = String(query ?? '').trim().slice(0, 200)
	if (!cleaned) return []
	const k = Math.min(Math.max(options.k ?? 40, 1), 200)
	const limit = Math.min(Math.max(options.limit ?? 40, 1), 200)
	const [vectorKeys, keywordKeys] = await Promise.all([vectorCandidates(cleaned, k), Promise.resolve(ftsCandidates(cleaned, k))])
	const allowed = allowedKeys([...new Set([...vectorKeys, ...keywordKeys])], options)
	return rrfFuse(
		vectorKeys.filter((key) => allowed.has(key)),
		keywordKeys.filter((key) => allowed.has(key)),
	).slice(0, limit)
}
