import OpenAI from 'openai'
import nextEnv from '@next/env'

import { openDatabase } from './lib/db.mjs'
import { logAiCall } from '../src/lib/ai-call-log.mjs'
import { embeddingConfiguration } from '../src/lib/embedding-config.mjs'
import {
	CHUNK_RULE,
	EMBEDDING_COST_PER_MILLION_CNY,
	EMBEDDING_DIM,
	EMBEDDING_MODEL,
	EMBEDDING_PROVIDER,
	normalizeVector,
} from '../src/lib/corpus-search-core.mjs'

nextEnv.loadEnvConfig(process.cwd())

// corpus_entry → vec0 + FTS5：一条记事一个向量，原文与白话译文一起嵌入（白话更利于语义召回）。
// 原文列一个字都不动；向量只是候选召回，采用事件仍走 assertEvidenceInSource() 逐字核对。
const argv = process.argv.slice(2)
if (argv.includes('--help')) {
	console.log(
		'用法：npm run corpus:embed -- [--fts-only] [--limit 20] [--from 904 --to 960] [--book 史書id] [--batch 10] [--cost-cap 5] [--model text-embedding-v4] [--force] [--dry-run]',
	)
	console.log('--fts-only 只重建 FTS5 trigram 索引，零成本零外发；先跑它即可用关键词召回。')
	console.log('--dry-run 只打印将送入模型的文本，不调 API、不写库；--force 在版本不变时强制重建。')
	console.log('向量化需要 DASHSCOPE_EMBEDDING_API_KEY（按量付费端点）；Token Plan 的 Key 只支持写作模型。')
	console.log('固定 1024 维（vec0 表已按此建表）；模型/语料 sha256/分块规则变化自动整表重建；中断后重跑只补未嵌入的记事。')
	process.exit(0)
}

function flag(name, fallback) {
	const index = argv.indexOf(`--${name}`)
	return index >= 0 ? argv[index + 1] : fallback
}

const dryRun = argv.includes('--dry-run')
const ftsOnly = argv.includes('--fts-only')
const force = argv.includes('--force')
const limit = Number(flag('limit', 0)) || 0
const batchSize = Math.max(1, Math.min(Number(flag('batch', 10)) || 10, 10))
const costCap = Number(flag('cost-cap', 5))
const onlyBook = flag('book', null)
const fromYear = Number(flag('from', 0)) || 0
const toYear = Number(flag('to', 0)) || 0
const model = flag('model', EMBEDDING_MODEL)
const dim = EMBEDDING_DIM
const astronomical = (year) => (year > 0 ? year : year + 1)

const { database } = openDatabase()
database.pragma('busy_timeout = 8000')

const stateRow = database.prepare("SELECT sha256 FROM corpus_state WHERE kind = 'corpus'").get()
const sourceSha256 = stateRow?.sha256 ?? ''
const current = database.prepare("SELECT * FROM corpus_embedding_state WHERE kind = 'corpus_entry'").get()
const versionChanged =
	!current ||
	force ||
	current.provider !== EMBEDDING_PROVIDER ||
	current.model !== model ||
	current.dim !== dim ||
	current.chunk_rule !== CHUNK_RULE ||
	current.source_sha256 !== sourceSha256

function rebuildFts() {
	const rows = database.prepare('SELECT entry_key AS entryKey, text, text_modern AS modern FROM corpus_entry').all()
	const insert = database.prepare('INSERT INTO corpus_entry_fts(entry_key, text, text_modern) VALUES (?, ?, ?)')
	database.transaction(() => {
		database.exec('DELETE FROM corpus_entry_fts')
		for (const row of rows) insert.run(row.entryKey, row.text, row.modern ?? '')
	})()
	console.log(`FTS5 trigram 索引已重建：${rows.length} 条记事。`)
}

if (ftsOnly) {
	rebuildFts()
	database.close()
	process.exit(0)
}

function chunkText(row) {
	const year = row.yearLabel ? `${row.yearLabel}：` : ''
	const modern = row.modern ? `\n白话：${row.modern}` : ''
	return `${year}${row.text}${modern}`.slice(0, 2000)
}

const where = ["e.text <> ''", "e.text NOT LIKE '↑%'", 'm.entry_key IS NULL']
const params = []
if (onlyBook) {
	where.push('e.book_id = ?')
	params.push(onlyBook)
}
if (fromYear) {
	where.push('e.year_astronomical >= ?')
	params.push(astronomical(fromYear))
}
if (toYear) {
	where.push('e.year_astronomical <= ?')
	params.push(astronomical(toYear))
}
if (limit) params.push(limit)

const todo = database
	.prepare(
		`SELECT e.entry_key AS entryKey, e.text, e.text_modern AS modern, e.year_label AS yearLabel,
				e.book_id AS bookId, e.year_astronomical AS year
		 FROM corpus_entry e LEFT JOIN corpus_entry_vec_meta m ON m.entry_key = e.entry_key
		 WHERE ${where.join(' AND ')}
		 ORDER BY e.book_id, e.year_astronomical, e.sequence${limit ? ' LIMIT ?' : ''}`,
	)
	.all(...params)

if (!todo.length) {
	console.log('没有待嵌入的记事（已全部完成，或该条件下没有记事）。')
	database.close()
	process.exit(0)
}

const estimatedTokens = todo.reduce((sum, row) => sum + chunkText(row).length, 0)
console.log(
	`本轮待嵌入 ${todo.length} 条 / 约 ${(estimatedTokens / 10000).toFixed(1)} 万 token，预估 ¥${((estimatedTokens / 1e6) * EMBEDDING_COST_PER_MILLION_CNY).toFixed(2)}。`,
)
if (dryRun) {
	for (const row of todo.slice(0, Math.min(5, todo.length))) {
		console.log(`--- ${row.entryKey} ---\n${chunkText(row)}`)
	}
	console.log('试运行结束：未调用模型、未写库。')
	database.close()
	process.exit(0)
}

const embeddingConfig = embeddingConfiguration()
if (!embeddingConfig) {
	console.error('缺少 DASHSCOPE_EMBEDDING_API_KEY（按量付费 Key）。当前写作模型的 Token Plan Key 不提供 embeddings；只建关键词索引用 --fts-only。')
	process.exit(1)
}
const client = new OpenAI({ ...embeddingConfig, maxRetries: 0, timeout: 180000 })

if (versionChanged) {
	database.transaction(() => {
		database.exec('DELETE FROM corpus_entry_vec')
		database.exec('DELETE FROM corpus_entry_vec_meta')
		database.exec("DELETE FROM corpus_embedding_state WHERE kind = 'corpus_entry'")
	})()
	console.log('模型、维度、分块规则或语料哈希已变化，向量索引整表重建。')
}

const insertVec = database.prepare('INSERT INTO corpus_entry_vec(entry_key, embedding, book_id, year) VALUES (?, ?, ?, ?)')
const insertMeta = database.prepare(
	`INSERT OR REPLACE INTO corpus_entry_vec_meta(entry_key, provider, model, dim, source_sha256, chunk_rule, indexed_at)
	 VALUES (?, ?, ?, ?, ?, ?, ?)`,
)
const upsertState = database.prepare(
	`INSERT INTO corpus_embedding_state(kind, source_sha256, provider, model, dim, chunk_rule, rows, indexed_at)
	 VALUES ('corpus_entry', ?, ?, ?, ?, ?, ?, ?)
	 ON CONFLICT(kind) DO UPDATE SET source_sha256 = excluded.source_sha256, provider = excluded.provider,
	   model = excluded.model, dim = excluded.dim, chunk_rule = excluded.chunk_rule,
	   rows = excluded.rows, indexed_at = excluded.indexed_at`,
)

let usedTokens = 0
const now = () => new Date().toISOString()
rebuildFts()

for (let index = 0; index < todo.length; index += batchSize) {
	const group = todo.slice(index, index + batchSize)
	const texts = group.map(chunkText)
	const batchTokens = texts.reduce((sum, text) => sum + text.length, 0)
	if ((usedTokens + batchTokens) / 1e6 * EMBEDDING_COST_PER_MILLION_CNY > costCap) {
		console.log(`已达到 --cost-cap ${costCap} 元，停止；重跑可从断点继续。`)
		break
	}
	let response
	try {
		response = await logAiCall(database, { purpose: '建立史料向量索引', detail: `第 ${index + 1} 批`, apiKey: embeddingConfig.apiKey }, {
			model,
			input: texts,
			dimensions: dim,
			encoding_format: 'float',
		}, (params) => client.embeddings.create(params))
	} catch (error) {
		console.error(`第 ${index + 1} 批 embedding 失败，已完成的批次已保留：${error instanceof Error ? error.message : String(error)}`)
		process.exit(1)
	}
	if (response.data.length !== group.length) {
		console.error(`第 ${index + 1} 批返回 ${response.data.length} 条向量，期望 ${group.length} 条，停止。`)
		process.exit(1)
	}
	database.transaction(() => {
		group.forEach((row, position) => {
			const vector = normalizeVector(response.data[position].embedding, dim)
			insertVec.run(row.entryKey, Buffer.from(vector.buffer), row.bookId, row.year)
			insertMeta.run(row.entryKey, EMBEDDING_PROVIDER, model, dim, sourceSha256, CHUNK_RULE, now())
		})
	})()
	usedTokens += batchTokens
	console.log(`已嵌入 ${Math.min(index + batchSize, todo.length)}/${todo.length} 条，累计约 ¥${((usedTokens / 1e6) * EMBEDDING_COST_PER_MILLION_CNY).toFixed(2)}。`)
}

const rows = (database.prepare('SELECT COUNT(*) AS count FROM corpus_entry_vec_meta').get() ?? { count: 0 }).count
upsertState.run(sourceSha256, EMBEDDING_PROVIDER, model, dim, CHUNK_RULE, rows, now())
console.log(`完成：向量索引共 ${rows} 条，FTS5 索引 ${(database.prepare('SELECT COUNT(*) AS count FROM corpus_entry_fts').get() ?? { count: 0 }).count} 条。`)
database.close()
