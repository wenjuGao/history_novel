import OpenAI from 'openai'
import nextEnv from '@next/env'

import { openDatabase } from './lib/db.mjs'
import { logAiCall } from '../src/lib/ai-call-log.mjs'
import { prices } from './lib/trial-model.mjs'
import { resolveBailianEndpoint, billingMode } from '../src/lib/bailian-endpoint.mjs'

nextEnv.loadEnvConfig(process.cwd())

// 文言记事 → 简体白话：一次性把 corpus_entry.text 逐条今译进 corpus_entry.text_modern，界面据此显示白话主行。
// 原文列一个字都不动（证据要能逐字回到本机古籍里比对），译文只是派生产物，重跑只会补空行。
const argv = process.argv.slice(2)
if (argv.includes('--help')) {
	console.log('用法：npm run corpus:modern -- [--limit 20] [--from 904 --to 960] [--batch 12] [--concurrency 3] [--book 史書id] [--cost-cap 20] [--model qwen3.8-flash] [--dry-run]')
	console.log('把 corpus_entry 的文言记事逐条翻译成简体中文白话文，写入 corpus_entry.text_modern。')
	console.log('--limit 只处理前 N 条待翻记事（配合 --dry-run 抽样核对译文）；--from/--to 按历史纪年只翻某个年代段。')
	console.log('--dry-run 调模型并记录 AI 调用日志，打印原文/白话对照，不保存译文、不计预算上限。')
	console.log('已翻过的条目自动跳过；中断后重跑接着往下翻。默认模型取 .env 的 BAILIAN_MODEL_FAST。')
	process.exit(0)
}

function flag(name, fallback) {
	const index = argv.indexOf(`--${name}`)
	return index >= 0 ? argv[index + 1] : fallback
}

const limit = Number(flag('limit', 0)) || 0
const fromYear = Number(flag('from', 0)) || 0
const toYear = Number(flag('to', 0)) || 0
const batchSize = Math.max(1, Math.min(Number(flag('batch', 12)) || 12, 40))
const concurrency = Math.max(1, Math.min(Number(flag('concurrency', 3)) || 3, 8))
const onlyBook = flag('book', null)
const costCap = Number(flag('cost-cap', 20))
const dryRun = argv.includes('--dry-run')
const model = flag('model', process.env.BAILIAN_MODEL_FAST?.trim() || 'qwen3.8-flash')
if (!prices[model]) {
	console.error(`模型 ${model} 不在已审核价格表里（可用：${Object.keys(prices).join('、')}）。`)
	process.exit(1)
}

const { database } = openDatabase()
database.pragma('busy_timeout = 8000')

// --from/--to 用界面同款的历史纪年（公元前为负、无零年），库里存的是天文纪年。
function astronomical(year) {
	return year > 0 ? year : year + 1
}

// 已判定为评述而拒收的不再重复请求（那是原文本身残缺），界面按原文显示。
// 「↑」起句是维基文库整理者的校注与图说，不是史事，候选区已排除，这里也不为其付费。
const where = ["(text_modern IS NULL OR text_modern = '')", "text <> ''", "text NOT LIKE '↑%'", "modern_model <> 'gloss-rejected'"]
const params = []
if (onlyBook) {
	where.push('book_id = ?')
	params.push(onlyBook)
}
if (fromYear) {
	where.push('year_astronomical >= ?')
	params.push(astronomical(fromYear))
}
if (toYear) {
	where.push('year_astronomical <= ?')
	params.push(astronomical(toYear))
}
if (limit) params.push(limit)
const pending = database.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(text)), 0) AS chars FROM corpus_entry').get()
const todo = database.prepare(
	`SELECT entry_key AS key, text, year_astronomical AS year, year_label AS yearLabel, book_id AS bookId
	 FROM corpus_entry WHERE ${where.join(' AND ')} ORDER BY book_id, year_astronomical, sequence${limit ? ' LIMIT ?' : ''}`,
).all(...params)

if (!todo.length) {
	console.log('没有待转白话的记事（corpus_entry.text_modern 已全部填好）。')
	process.exit(0)
}

const sourceChars = todo.reduce((sum, row) => sum + row.text.length, 0)
console.log(`全库 ${pending.count} 条 / ${(pending.chars / 10000).toFixed(1)} 万字，本轮待翻 ${todo.length} 条 / ${(sourceChars / 10000).toFixed(1)} 万字。`)
if (dryRun) console.log('试运行：打印对照并记录 AI 调用日志，不保存译文。')

const apiKey = process.env.DASHSCOPE_API_KEY?.trim()
if (!apiKey) {
	console.error('缺少 DASHSCOPE_API_KEY，无法调用模型。')
	process.exit(1)
}
const baseURL = resolveBailianEndpoint(process.env.BAILIAN_BASE_URL)
const mode = billingMode(baseURL)
const client = new OpenAI({ apiKey, baseURL, maxRetries: 0, timeout: 180000 })

const SYSTEM = [
	'你是古籍今译助手。把用户给出的编号史料记事逐条翻译成简体中文白话文。',
	'要求：',
	'1) 一条对一条，不合并、不遗漏、不补充史料之外的事实，也不作评述与感叹。',
	'2) 人名、地名、官职、年号、国号照原文保留，改用简体用字（司馬懿→司马懿、資治通鑑→资治通鉴）。',
	'3) 遇到校勘与补文标记（〔…〕、[…]、（…））按整理后的正文理解，译文里不要出现这些符号。',
	'4) 每条一到三句现代汉语，把时间、地点、人物、因果和结果说清楚；文言省略的主语按文意补全。',
	'5) 严格只输出 JSON 数组，形如 [{"i":1,"modern":"……"}]，不要解释、不要代码围栏。',
].join('\n')

const updateModern = database.prepare('UPDATE corpus_entry SET text_modern = ?, modern_model = ?, modern_at = ? WHERE entry_key = ?')
const markRejected = database.prepare("UPDATE corpus_entry SET modern_model = 'gloss-rejected', modern_at = ? WHERE entry_key = ?")

function batches() {
	const groups = []
	for (let index = 0; index < todo.length; index += batchSize) groups.push(todo.slice(index, index + batchSize))
	return groups
}

function promptFor(group) {
	const lines = group.map((row, index) => {
		const year = row.year > 0 ? `（公元约 ${row.year} 年${row.yearLabel ? ` · ${row.yearLabel}` : ''}）` : ''
		return `${index + 1}. ${year}${row.text}`
	})
	return `请逐条今译下面 ${group.length} 条史料记事，按编号输出 JSON 数组：\n${lines.join('\n')}`
}

/** 原文乱码、残缺时模型会改成「（注：……）」这类评述；评述不是译文，这条留在待翻，界面回退原文。 */
const GLOSS = /[（(]\s*[注按]|按[：:]|乱码|原文[^\n]{0,8}(?:残缺|不清|缺|佚)|无法[^\n]{0,6}(?:翻译|辨认|判断|确认)|据(?:史料|史实)?(?:推测|补)|疑[为是](?:乱码|脱文|阙文)/

/** 模型偶尔会在 JSON 前后加解释或代码围栏；只认第一段方括号里的数组，解析不出就整批判失败。 */
function parseModern(content, count) {
	const raw = String(content ?? '')
	const start = raw.indexOf('[')
	const stop = raw.lastIndexOf(']')
	if (start < 0 || stop <= start) return null
	let parsed
	try {
		parsed = JSON.parse(raw.slice(start, stop + 1))
	} catch {
		return null
	}
	if (!Array.isArray(parsed)) return null
	const byIndex = new Map()
	const rejected = new Set()
	for (const [position, item] of parsed.entries()) {
		const entry = (item ?? {})
		const index = Number.isInteger(entry.i) ? entry.i : position + 1
		const modern = typeof entry.modern === 'string' ? entry.modern.trim() : ''
		if (!modern) continue
		if (GLOSS.test(modern)) {
			rejected.add(index)
			continue
		}
		byIndex.set(index, modern.slice(0, 1200))
	}
	if (byIndex.size < Math.ceil(count / 2)) return null
	return { byIndex, rejected }
}

let spent = 0
let done = 0
let failed = 0
let written = 0
let rejectedCount = 0
const startedAt = Date.now()

async function runBatch(group, number, total) {
	const messages = [
		{ role: 'system', content: SYSTEM },
		{ role: 'user', content: promptFor(group) },
	]
	const maxTokens = 400 * group.length
	if (!dryRun) {
		const bound = (Buffer.byteLength(JSON.stringify(messages), 'utf8') * prices[model][0] + maxTokens * prices[model][1]) / 1e6
		if (spent + bound > costCap) throw new Error(`预算上限 ${costCap} 元已到，停止发起新的模型请求。`)
	}
	const response = await logAiCall(database, { purpose: '史料白话翻译', detail: `第 ${number}/${total} 批`, apiKey },
		{ model, messages, max_tokens: maxTokens, temperature: 0.2, enable_thinking: false, stream: false },
		(params) => client.chat.completions.create(params))
	const usage = response.usage
	// 包量（token-plan）计费拿不到真实价钱，也按同一价格表折算，预算上限才不会形同虚设。
	if (usage) spent += (usage.prompt_tokens * prices[model][0] + usage.completion_tokens * prices[model][1]) / 1e6
	const parsedBatch = parseModern(response.choices?.[0]?.message?.content, group.length)
	if (!parsedBatch) {
		failed += 1
		console.error(`批次 ${number}/${total} 译文解析失败，本批保持待翻。`)
		return
	}
	const { byIndex, rejected } = parsedBatch
	if (dryRun) {
		for (const [index, row] of group.entries()) {
			console.log(`\n原文：${row.text}`)
			console.log(`白话：${byIndex.get(index + 1) ?? (rejected.has(index + 1) ? '（评述，不入库）' : '（缺）')}`)
		}
		done += group.length
		return
	}
	database.transaction(() => {
		const stamp = new Date().toISOString()
		for (const [index, row] of group.entries()) {
			const modern = byIndex.get(index + 1)
			if (!modern) {
				// 记为已判定但拒收，重跑不再为同一处乱码原文重复付费；界面按原文显示。
				if (rejected.has(index + 1)) markRejected.run(stamp, row.key)
				continue
			}
			updateModern.run(modern, model, stamp, row.key)
			written += 1
		}
	})()
	rejectedCount += rejected.size
	done += group.length
	const rate = done / Math.max(1, (Date.now() - startedAt) / 1000)
	console.log(`批次 ${number}/${total}：累计已翻 ${written} 条，${rate.toFixed(1)} 条/秒，已用约 ${spent.toFixed(3)} 元。`)
}

const groups = batches()
console.log(`模型 ${model} @ ${baseURL}（计费 ${mode}），共 ${groups.length} 批 × ≤${batchSize} 条，并发 ${concurrency}，上限 ${costCap} 元。`)

let cursor = 0
async function worker() {
	for (;;) {
		const index = cursor
		cursor += 1
		if (index >= groups.length) return
		await runBatch(groups[index], index + 1, groups.length)
	}
}
await Promise.all(Array.from({ length: Math.min(concurrency, groups.length) }, () => worker()))

if (dryRun) {
	console.log(`\n试运行结束：打印 ${done} 条对照，未写库。核对无误后去掉 --dry-run 正式翻。`)
} else {
	const left = database.prepare("SELECT COUNT(*) AS count FROM corpus_entry WHERE text_modern = '' OR text_modern IS NULL").get().count
	console.log(`本轮写入 ${written} 条，拒收评述 ${rejectedCount} 条，剩余待翻 ${left} 条，失败批次 ${failed} 个，折算已用约 ${spent.toFixed(3)} 元（计费 ${mode}）。`)
	if (failed) console.log('失败批次未写库，直接重跑本命令即可继续。')
	if (rejectedCount) console.log('拒收的是原文本身残缺、模型只能作评述的记事：译文留空，界面按原文显示，重跑不再重复请求。')
}
