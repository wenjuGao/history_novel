import 'server-only'

import { db } from '@/lib/db'
import { searchCorpusEntries } from '@/lib/corpus-search'
import { corpusDocumentIds, pinCorpus } from '@/lib/source-text'
import { corpusBooksForScope, corpusPersonPairs } from '@/lib/corpus-persons'
import { yearsCoverage, yearsIndexReady } from '@/lib/person-years'
import { astronomicalToHistorical } from './history-time'
import { eraSegments } from './era-segments.mjs'
import { CUE_KINDS, detectCues } from './corpus-character-cues.mjs'
import { toSimplified } from './text-simplified.mjs'
import type { RevealCue } from '@/lib/plot-events'

// 史料事件列表：以事件为主，先按第 01 步的时间阶段取出带年纪事，再标出每条记事体现的人物性格与精神风貌。
// 只读预处理出的现成索引（corpus_entry / corpus_entry_person），零 Token、不落库；勾选核对并采用后才写事件与人物。
// 已勾选人物不再是用前提，只作为排序加权与补写弹窗的检索条件。

const VERBS = '擊攻破斬伐討誅圍降奔敗擒獲戰立廢弑篡執虜克陷平救殺'

/** 区间内一次取全再筛选、分页；超过它说明时间阶段过大，提示收窄而不是静默截断。 */
const scanCeiling = 9000

export type CorpusEventCandidate = {
	key: string
	year: number
	yearLabel: string
	period: string
	/** 史料原文，繁体逐字，用于证据核对。 */
	text: string
	/** 简体白话译文（离线预翻，未翻时为空串）。 */
	modern: string
	title: string
	volume: string
	bookId: string
	bookName: string
	documentId: string | null
	url: string
	names: string[]
	participantIds: string[]
	/** 未导入本作品的人名，采用时需一并建成人物。 */
	missingNames: string[]
	cues: RevealCue[]
	/** 1＝有品性线索，2＝行动记事，3＝事务性记事。 */
	tier: number
	hasDeath: boolean
	/** 该项目已采用同一记事生成的事件，列表里标「已采用」并禁止重复写入。 */
	adopted: boolean
	score: number
	/** 仅 semantic 检索时给出：RRF 融合名次换算的相关度，只用于排序，不作为证据。 */
	semanticScore?: number
}

export type CorpusEventResult = {
	ready: boolean
	candidates: CorpusEventCandidate[]
	note: string
	coverage: { from: number; to: number } | null
	/** 过滤后符合该时间阶段的记事总数，用于「加载更多」。 */
	total: number
	kinds: Array<{ kind: string; count: number }>
	people: number
	/** 密度带的区间（天文纪年）：不随列表的区间选择缩小。 */
	band: { from: number; to: number } | null
	timeline: TimelineBucket[]
	eras: EventEra[]
	network: CorpusNetwork | null
}

/** 密度带的一年：按品性线索分档计数，已采用的另记一组，作者据此判断哪一段值得写成戏。 */
export type TimelineBucket = {
	year: number
	tier1: number
	tier2: number
	tier3: number
	adopted1: number
	adopted2: number
	adopted3: number
	deaths: number
	people: number
}

/** 年号段（天文纪年闭区间），用于密度带的年号缎带与列表分组。 */
export type EventEra = { era: string; from: number; to: number }

export type NetworkNode = {
	/** 显示用简体名；写库与匹配仍以史料原名为准，所以人物一律靠 characterId 定位。 */
	name: string
	characterId: string | null
	selected: boolean
	mentions: number
	deaths: number
	firstYear: number | null
	lastYear: number | null
}

export type NetworkEdge = {
	from: string
	to: string
	/** adopted＝已核定关系；pending＝待核线索；candidate＝史料强共现，尚未写入关系。 */
	status: 'adopted' | 'pending' | 'candidate'
	weight: number
	label: string
	relationId: string | null
	evidence: string
	documentId: string | null
	url: string
	/** 天文纪年，与 candidates 一致；「写入待核线索」的表单预填时由界面转历史纪年。 */
	startYear: number | null
	endYear: number | null
}

export type CorpusNetwork = { nodes: NetworkNode[]; edges: NetworkEdge[]; hidden: number; note: string }

export type CorpusEventQuery = {
	startYear: number
	endYear: number
	limit?: number
	offset?: number
	/** 只保留该品性类别命中的记事。 */
	kind?: string | null
	/** 事务性除拜赠谥记事默认折叠，作者可显式要求显示。 */
	includeAdministrative?: boolean
	/** 事件补写弹窗按已勾选人物检索相关记事；主列表不设此条件。 */
	onlySelectedPeople?: boolean
	/** 密度带与年号缎带要的区间：勾区间刷选时列表变窄，带子仍是整个时间阶段。 */
	bandFrom?: number | null
	bandTo?: number | null
	/** 人物轨反查：只看这个人出现的记事（按显示名匹配）。 */
	person?: string | null
	/** 关系弧图数据量不小，只在面板展开时请求。 */
	withNetwork?: boolean
	/** 按题意找史料：向量 + FTS5 混合召回的查询词；不传时保持原有的年代排序。 */
	semantic?: string | null
}

/** 弧图一次最多带出的人物：再多线就糊成一团，超出部分只计入 hidden 并提示收窄区间。 */
const networkNodeLimit = 48

/** 记事回读的最小结构：采用时按这个形状取本机史料，不接受界面传来的年代与原文。 */
export type CorpusEntryRow = {
	key: string
	year: number
	yearLabel: string
	period: string
	text: string
	modern: string
	volume: string
	bookId: string
	bookName: string
	url: string
	names: string[]
}

/** 回读结果补上标题与建议标题所需字段，以及该书在 documents 里的固定资料行。 */
export type CorpusEntry = CorpusEntryRow & { title: string; documentId: string | null }

// 标题只是一个可比对的开头：证据文本原样保留，界面里由作者改写。
// 白话译文常以「起初／这一年／过了不久」这类连接词起句，跳过去取下一句才有信息量。
// 文言本身没有连接词起句，且用「、」并列官称，所以按白话/文言分档取长度与断句，才不把标题切在「兼管左」这种半词上。
const LEAD_INS = new Set(['初', '起初', '先是', '是岁', '是年', '是时', '当年', '这一年', '未几', '既而', '顷之', '已而', '至是', '寻', '会', '及'])

const MODERN_CLAUSES = /[，；。！？]/
const CLASSICAL_CLAUSES = /[，、；。]/

function suggestTitle(text: string, clauses: RegExp, maxLength: number) {
	const head = text
		.split(clauses)
		.map((part) => part.trim())
		.find((part) => part && !LEAD_INS.has(part) && !isTimeClause(part))
	return (head ?? text.slice(0, maxLength)).slice(0, maxLength).trim()
}

/** 「昭宗在华州时」「戊子日」这种起句只是把时间交代清楚，取它当标题没有信息量。 */
function isTimeClause(part: string) {
	return part.length <= 10 && /[时后日际]$/.test(part)
}

/** 1644 年以后本机没有可用的共享古籍：说清缺哪一段、下一步做什么，比只说「没有数据」有用。 */
function missingTailLines(endYear: number): string[] {
	const lines: string[] = []
	if (endYear > 1644) lines.push('清代史料（《续资治通鉴》960—1368、《清史稿》1616—1911）已在书目里挂号但尚未抓取，等有网络时分别执行 npm run corpus:fetch -- --book xuzizhitongjian 与 --book qingshi 补抓。')
	if (endYear >= 1912) lines.push('1912—1949 没有可合规抓取的古籍原文，请到第 03 步上传资料并导入。')
	return lines
}

/** 区间里整段查不到记事，多半是本机缺书而不是当时没有事；说清楚缺哪一段，作者才知道要手工补。 */
function gapNote(startYear: number, endYear: number, years: number[]): string {
	let last = -Infinity
	let first = Infinity
	for (const year of years) {
		if (year > last) last = year
		if (year < first) first = year
	}
	if (!years.length) return `本区间（${startYear}—${endYear}）本机没有已定年的记事，请手工新增。${missingTailLines(endYear).join('')}`
	if (last <= endYear - 10) {
		const lines = [`本机已定年记事止于 ${last} 年，${last + 1}—${endYear} 这一段暂无共享史料。`]
		lines.push(...missingTailLines(endYear))
		return lines.join('')
	}
	if (first >= startYear + 10) return `本机已定年记事自 ${first} 年起，${startYear}—${first - 1} 这一段暂无共享史料，该段请手工新增事件。`
	return ''
}

export async function corpusEventCandidates(projectId: string, query: CorpusEventQuery): Promise<CorpusEventResult> {
	const {
		startYear,
		endYear,
		limit = 60,
		offset = 0,
		kind = null,
		includeAdministrative = false,
		onlySelectedPeople = false,
		bandFrom = null,
		bandTo = null,
		person = null,
		withNetwork = false,
	} = query
	const ready = yearsIndexReady()
	const coverage = yearsCoverage()
	const empty: CorpusEventResult = {
		ready,
		candidates: [],
		note: '',
		coverage,
		total: 0,
		kinds: [],
		people: 0,
		band: null,
		timeline: [],
		eras: [],
		network: null,
	}
	if (!ready) return { ...empty, note: '带年纪事尚未预处理，请先执行 npm run corpus:years。' }
	if (!Number.isInteger(startYear) || !Number.isInteger(endYear) || startYear > endYear) {
		return { ...empty, note: '请填写有效且不颠倒的起止年份。' }
	}
	// 密度带始终是整个时间阶段：界面里刷选只让列表变窄，带子不能跟着缩，否则看不出被排除的那段有多少记事。
	const scanFrom = Math.min(startYear, bandFrom ?? startYear)
	const scanTo = Math.max(endYear, bandTo ?? endYear)

	const people = db.prepare('SELECT id, name, selected FROM characters WHERE project_id = ?').all(projectId) as Array<{
		id: string
		name: string
		selected: number
	}>
	const idsByName = new Map<string, string[]>()
	for (const person of people) idsByName.set(person.name, [...(idsByName.get(person.name) ?? []), person.id])
	const selectedNames = new Set(people.filter((person) => person.selected === 1).map((person) => person.name))
	const outOfRange = coverage !== null && (coverage.to < startYear || coverage.from > endYear)
	if (outOfRange) {
		return {
			...empty,
			people: selectedNames.size,
			note: `已定年史料覆盖 ${coverage.from} 至 ${coverage.to} 年，当前区间之外请手工新增。${missingTailLines(endYear).join('')}`,
		}
	}

	// 语料范围收敛到与本项目时间阶段有交集的书目，避免把不相干史书的记事混进同一时间轴。
	const books = corpusBooksForScope(projectId)
	const bookIds = books.map((book) => book.id)
	if (!bookIds.length) {
		const tail = missingTailLines(endYear).join('')
		return {
			...empty,
			note: tail
				? `本机已入库的古籍与该时间阶段没有相交的书目。${tail}`
				: '本机没有与该时间阶段相交的古籍，请先执行 npm run corpus:index 与 npm run corpus:persons。',
		}
	}
	const placeholders = bookIds.map(() => '?').join(',')
	const rows = db
		.prepare(
			`SELECT e.entry_key AS key, e.book_id AS bookId, b.name AS bookName, e.volume_name AS volume,
					e.year_astronomical AS year, e.year_label AS yearLabel, e.period, e.text, e.text_modern AS modern,
					e.has_death AS hasDeath, e.source_url AS url, p.name AS name
			 FROM corpus_entry e
			 LEFT JOIN corpus_entry_person p ON p.entry_key = e.entry_key
			 JOIN corpus_book b ON b.book_id = e.book_id
			 WHERE e.book_id IN (${placeholders}) AND e.year_astronomical >= ? AND e.year_astronomical <= ?
			   AND e.text NOT LIKE '↑%'
			 ORDER BY e.year_astronomical, e.sequence LIMIT ?`,
		)
		.all(...bookIds, scanFrom, scanTo, scanCeiling * 4) as Array<{
		key: string
		bookId: string
		bookName: string
		volume: string
		year: number
		yearLabel: string
		period: string
		text: string
		modern: string | null
		hasDeath: number
		url: string
		name: string | null
	}>

	// 语义召回是可选增强：不传 semantic 时完全保持原有年代排序；向量只是候选，证据仍逐字校验。
	const semanticQuery = query.semantic?.trim() ?? ''
	const semanticScores = semanticQuery
		? new Map(
				(await searchCorpusEntries(semanticQuery, { bookIds, fromYear: scanFrom, toYear: scanTo, k: 60, limit: 200 })).map((hit) => [
					hit.entryKey,
					hit.score,
				]),
			)
		: null

	const documentIds = new Map(corpusDocumentIds(projectId, bookIds).map((row) => [row.bookId, row.id]))
	const grouped = new Map<string, { row: (typeof rows)[number]; names: Set<string> }>()
	for (const row of rows) {
		const entry = grouped.get(row.key) ?? { row, names: new Set<string>() }
		if (row.name) entry.names.add(row.name)
		grouped.set(row.key, entry)
	}
	if (grouped.size >= scanCeiling) {
		return { ...empty, note: `该时间阶段的记事过多（已超过 ${scanCeiling} 条），请收窄第 01 步的年代区间。` }
	}

	const claimed = new Set(
		(db.prepare('SELECT source_key AS sourceKey FROM plot_events WHERE project_id = ?').all(projectId) as Array<{ sourceKey: string | null }>)
			.map((row) => row.sourceKey)
			.filter((value): value is string => Boolean(value)),
	)

	const all: CorpusEventCandidate[] = []
	// 弧图要按史料原名匹配关系与共现，所以另存一份未转简体的名单，输出前不混用。
	const raw: RawEntry[] = []
	for (const [key, entry] of grouped) {
		const row = entry.row
		const names = [...entry.names]
		const found = detectCues(row.text)
		if (found.tier === 0) continue
		raw.push({ year: row.year, names, hasDeath: row.hasDeath === 1 })
		const participantIds = names.flatMap((name) => idsByName.get(name) ?? [])
		const missingNames = names.filter((name) => !idsByName.has(name))
		// 排序分：品性线索最能支撑「这个事件值得写成戏」，其次是已勾选人物在场、参与人数与死亡记事。
		let score = found.tier === 1 ? 40 : found.tier === 2 ? 12 : 0
		score += names.length * 4
		if (participantIds.length) score += 10
		if (names.some((name) => selectedNames.has(name))) score += 18
		if (row.hasDeath) score += 6
		if ([...row.text].some((char) => VERBS.includes(char))) score += 4
		if (row.text.length > 160) score -= 2
		// 译文里偶尔漏出繁体字（引文中的「嫗」这类），显示前再过一遍简体。
		const modern = toSimplified(row.modern ?? '')
		all.push({
			key: `corpus:${key}`,
			year: row.year,
			// 原文、人名与品性命中词按抓取时的繁体入库，展示一律转简体；证据校验仍走 text 原句。
			yearLabel: toSimplified(row.yearLabel),
			period: toSimplified(row.period),
			text: row.text,
			modern,
			title: modern ? suggestTitle(modern, MODERN_CLAUSES, 40) : suggestTitle(toSimplified(row.text), CLASSICAL_CLAUSES, 30),
			volume: toSimplified(row.volume),
			bookId: row.bookId,
			bookName: toSimplified(row.bookName),
			documentId: documentIds.get(row.bookId) ?? null,
			url: row.url,
			names: names.map((name) => toSimplified(name)),
			participantIds,
			missingNames: missingNames.map((name) => toSimplified(name)),
			cues: found.cues.map((cue) => ({ kind: cue.kind, word: toSimplified(cue.word), span: toSimplified(cue.span) })),
			tier: found.tier,
			hasDeath: row.hasDeath === 1,
			adopted: claimed.has(`corpus:${key}`),
			score,
			semanticScore: semanticScores?.get(key),
		})
	}

	const kinds = [{ kind: '品性评述', count: 0 }, ...CUE_KINDS.map((group) => ({ kind: group.kind, count: 0 }))]
	const kindIndex = new Map(kinds.map((item) => [item.kind, item]))
	for (const item of all) {
		for (const cue of item.cues) {
			const bucket = kindIndex.get(cue.kind)
			if (bucket) bucket.count += 1
		}
	}

	// 密度带与年号缎带覆盖整个时间阶段，列表只显示刷选窗口内的记事。
	const windowed = all.filter((item) => item.year >= startYear && item.year <= endYear)
	// 勾选项存的是史料原名（繁体），要跟展示用的简体名比较得先转一遍，否则「只看过的人物」永远筛不出东西。
	const selectedDisplay = new Set([...selectedNames].map((name) => toSimplified(name)))

	let pool = windowed
	if (!includeAdministrative) pool = pool.filter((item) => item.tier !== 3)
	if (kind) pool = pool.filter((item) => item.cues.some((cue) => cue.kind === kind))
	if (onlySelectedPeople) pool = pool.filter((item) => item.names.some((name) => selectedDisplay.has(name)))
	if (person) pool = pool.filter((item) => item.names.includes(person))

	// 传了 semantic 时相关度优先、年代次之；默认仍按年代优先，界面行为不变。
	const filtered = pool
		.slice()
		.sort((a, b) =>
			semanticScores
				? (b.semanticScore ?? 0) - (a.semanticScore ?? 0) || a.year - b.year || b.score - a.score || b.text.length - a.text.length
				: a.year - b.year || b.score - a.score || b.text.length - a.text.length,
		)
	const rawWindow = raw.filter((item) => item.year >= startYear && item.year <= endYear)
	return {
		ready,
		candidates: filtered.slice(offset, offset + limit),
		note: gapNote(startYear, endYear, rows.filter((row) => row.year >= startYear && row.year <= endYear).map((row) => row.year)),
		coverage,
		total: filtered.length,
		kinds,
		people: selectedNames.size,
		band: { from: scanFrom, to: scanTo },
		timeline: buildTimeline(all),
		eras: eraSegments(pickEraLabels(rows), scanFrom, scanTo).map((segment) => ({ ...segment, era: toSimplified(segment.era) })),
		network: withNetwork ? buildNetwork(projectId, rawWindow, { idsByName, selectedNames, documentIds }) : null,
	}
}

/** 一年里的记事按品性分档计数，已采用的另记一组，供密度带区分「看过并采用」与「还没核」。 */
function buildTimeline(items: CorpusEventCandidate[]): TimelineBucket[] {
	const byYear = new Map<number, TimelineBucket & { names: Set<string> }>()
	for (const item of items) {
		const bucket = byYear.get(item.year) ?? { ...emptyBucket(item.year), names: new Set<string>() }
		const tierKey = `tier${item.tier}` as keyof Pick<TimelineBucket, 'tier1' | 'tier2' | 'tier3'>
		const adoptedKey = `adopted${item.tier}` as keyof Pick<TimelineBucket, 'adopted1' | 'adopted2' | 'adopted3'>
		bucket[tierKey] += 1
		if (item.adopted) bucket[adoptedKey] += 1
		if (item.hasDeath) bucket.deaths += 1
		for (const name of item.names) bucket.names.add(name)
		byYear.set(item.year, bucket)
	}
	return [...byYear.values()]
		.sort((a, b) => a.year - b.year)
		.map(({ names, ...bucket }) => ({ ...bucket, people: names.size }))
}

function emptyBucket(year: number): TimelineBucket {
	return { year, tier1: 0, tier2: 0, tier3: 0, adopted1: 0, adopted2: 0, adopted3: 0, deaths: 0, people: 0 }
}

/** 一年可能有多本书各写一条标题：带补注的编年标题（通鉴）优先，它才代表该年通行的纪年。 */
function pickEraLabels(rows: Array<{ year: number; yearLabel: string }>) {
	const byYear = new Map<number, string>()
	for (const row of rows) {
		const current = byYear.get(row.year)
		if (current === undefined || (!/[（(〈]/.test(current) && /[（(〈]/.test(row.yearLabel))) byYear.set(row.year, row.yearLabel)
	}
	return [...byYear].map(([year, label]) => ({ year, label }))
}

type RawEntry = { year: number; names: string[]; hasDeath: boolean }

/**
 * 弧图数据：区间内出现过的人 + 他们之间的核定关系／待核线索／史料强共现。
 * 人名一律先按史料原名（繁体）匹配，输出时才转简体，所以界面只认 characterId，不拿显示名回查。
 */
function buildNetwork(
	projectId: string,
	entries: RawEntry[],
	{ idsByName, selectedNames, documentIds }: { idsByName: Map<string, string[]>; selectedNames: Set<string>; documentIds: Map<string, string> },
): CorpusNetwork {
	const tally = new Map<string, { mentions: number; deaths: number; firstYear: number; lastYear: number }>()
	for (const entry of entries) {
		for (const name of entry.names) {
			const row = tally.get(name) ?? { mentions: 0, deaths: 0, firstYear: entry.year, lastYear: entry.year }
			row.mentions += 1
			if (entry.hasDeath) row.deaths += 1
			row.firstYear = Math.min(row.firstYear, entry.year)
			row.lastYear = Math.max(row.lastYear, entry.year)
			tally.set(name, row)
		}
	}
	const ranked = [...tally].sort(
		(a, b) =>
			Number(selectedNames.has(b[0])) - Number(selectedNames.has(a[0])) ||
			b[1].mentions - a[1].mentions ||
			a[0].localeCompare(b[0], 'zh'),
	)
	const kept = ranked.slice(0, networkNodeLimit)
	const keptNames = kept.map(([name]) => name)
	const inKept = new Set(keptNames)

	const relations = db
		.prepare(
			`SELECT r.id, r.label, r.evidence, r.document_id AS documentId, r.review_status AS reviewStatus,
					r.start_year AS startYear, r.end_year AS endYear, f.name AS fromName, t.name AS toName
			 FROM historical_relations r
			 JOIN characters f ON f.id = r.from_id JOIN characters t ON t.id = r.to_id
			 WHERE r.project_id = ?`,
		)
		.all(projectId) as Array<{
		id: string
		label: string
		evidence: string
		documentId: string | null
		reviewStatus: string
		startYear: number | null
		endYear: number | null
		fromName: string
		toName: string
	}>

	const edges: NetworkEdge[] = []
	const covered = new Set<string>()
	for (const row of relations) {
		if (!inKept.has(row.fromName) || !inKept.has(row.toName) || row.fromName === row.toName) continue
		covered.add(pairKey(row.fromName, row.toName))
		edges.push({
			from: toSimplified(row.fromName),
			to: toSimplified(row.toName),
			status: row.reviewStatus === 'confirmed' ? 'adopted' : 'pending',
			weight: 1,
			label: row.label,
			relationId: row.id,
			evidence: row.evidence,
			documentId: row.documentId,
			url: '',
			startYear: row.startYear,
			endYear: row.endYear,
		})
	}

	const pairs = corpusPersonPairs(projectId, keptNames, { limit: networkNodeLimit * 2 }).filter((pair) => !covered.has(pairKey(pair.from, pair.to)))
	const spans = new Map<string, { first: number; last: number }>()
	const wanted = new Set(pairs.map((pair) => pairKey(pair.from, pair.to)))
	for (const entry of entries) {
		for (const first of entry.names) {
			for (const second of entry.names) {
				if (first >= second) continue
				const key = pairKey(first, second)
				if (!wanted.has(key)) continue
				const span = spans.get(key) ?? { first: entry.year, last: entry.year }
				spans.set(key, { first: Math.min(span.first, entry.year), last: Math.max(span.last, entry.year) })
			}
		}
	}
	for (const pair of pairs) {
		const span = spans.get(pairKey(pair.from, pair.to))
		edges.push({
			from: toSimplified(pair.from),
			to: toSimplified(pair.to),
			status: 'candidate',
			weight: pair.co,
			label: `史料同段共现 ${pair.co} 次／${pair.volumes} 卷`,
			relationId: null,
			evidence: pair.evidence,
			documentId: documentIds.get(pair.bookId) ?? null,
			url: pair.evidenceUrl,
			startYear: span ? astronomicalToHistorical(span.first) : null,
			endYear: span ? astronomicalToHistorical(span.last) : null,
		})
	}

	const degree = new Map<string, number>()
	for (const edge of edges) {
		for (const name of [edge.from, edge.to]) degree.set(name, (degree.get(name) ?? 0) + 1)
	}
	const nodes: NetworkNode[] = kept
		.map(([name, row]) => ({
			name: toSimplified(name),
			characterId: idsByName.get(name)?.[0] ?? null,
			selected: selectedNames.has(name),
			mentions: row.mentions,
			deaths: row.deaths,
			firstYear: row.firstYear,
			lastYear: row.lastYear,
		}))
		.sort((a, b) => (a.firstYear ?? 0) - (b.firstYear ?? 0) || (b.characterId === null ? -1 : 0) - (a.characterId === null ? -1 : 0) || a.name.localeCompare(b.name, 'zh'))
	const hidden = Math.max(tally.size - kept.length, 0)
	const orphan = nodes.filter((node) => !(degree.get(node.name) ?? 0)).length
	return {
		nodes,
		edges,
		hidden,
		note: hidden
			? `区间内出现 ${tally.size} 人，只画最常出现的 ${kept.length} 位（另有 ${hidden} 人未画）；${orphan} 位暂无关联线。`
			: `${nodes.length} 位、${edges.length} 条关联${orphan ? `，其中 ${orphan} 位没有关联线` : ''}。`,
	}
}

function pairKey(a: string, b: string) {
	return a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`
}

/** 采用时按记事键回读：标题、年代、原文与出处一律取本机史料，界面传来的同名文本不作依据。 */
export function corpusEntriesByIds(projectId: string, keys: string[]): { entries: CorpusEntry[]; missing: string[] } {
	const stripped = [...new Set(keys.map((key) => key.replace(/^corpus:/, '')).filter(Boolean))]
	if (!stripped.length) return { entries: [], missing: [] }
	const placeholders = stripped.map(() => '?').join(',')
	const rows = db
		.prepare(
			`SELECT e.entry_key AS key, e.book_id AS bookId, b.name AS bookName, e.volume_name AS volume,
					e.year_astronomical AS year, e.year_label AS yearLabel, e.period, e.text, e.text_modern AS modern, e.source_url AS url, p.name AS name
			 FROM corpus_entry e
			 LEFT JOIN corpus_entry_person p ON p.entry_key = e.entry_key
			 JOIN corpus_book b ON b.book_id = e.book_id
			 WHERE e.entry_key IN (${placeholders})
			 ORDER BY e.year_astronomical, e.sequence`,
		)
		.all(...stripped) as Array<Omit<CorpusEntryRow, 'names'> & { name: string | null }>
	const grouped = new Map<string, CorpusEntryRow>()
	for (const row of rows) {
		const entry = grouped.get(row.key) ?? { ...row, names: [] as string[] }
		if (row.name && !entry.names.includes(row.name)) entry.names.push(row.name)
		grouped.set(row.key, entry)
	}
	const found = [...grouped.values()]
	// 出处行缺失时先补齐固定资料（幂等），否则证据无法定位到本机古籍原文。
	const documentIds = new Map(corpusDocumentIds(projectId, [...new Set(found.map((row) => row.bookId))]).map((row) => [row.bookId, row.id]))
	if (found.length && found.some((row) => !documentIds.has(row.bookId))) {
		pinCorpus(projectId)
		for (const row of corpusDocumentIds(projectId, [...new Set(found.map((entry) => entry.bookId))])) documentIds.set(row.bookId, row.id)
	}
	const withDocuments = found.map((row) => {
		const modern = toSimplified(row.modern ?? '')
		return {
			...row,
			modern,
			title: modern ? suggestTitle(modern, MODERN_CLAUSES, 40) : suggestTitle(toSimplified(row.text), CLASSICAL_CLAUSES, 30),
			documentId: documentIds.get(row.bookId) ?? null,
		}
	})
	const missing = stripped.filter((key) => !grouped.has(key))
	return { entries: withDocuments, missing }
}

export type BroughtPerson = {
	name: string
	/** 本项目已有的同名人物；为空表示采用时需要新建。 */
	characterId: string | null
	/** 命中该人物的记事条数（本次勾选范围内）。 */
	eventCount: number
	firstYear: number | null
	lastYear: number | null
}

/** 勾选记事带出的人物预览：按人名去重，并标出哪些还需要建立人物档案。 */
export function charactersForEventKeys(projectId: string, keys: string[]): BroughtPerson[] {
	const { entries } = corpusEntriesByIds(projectId, keys)
	const existing = new Map(
		(db.prepare('SELECT id, name FROM characters WHERE project_id = ?').all(projectId) as Array<{ id: string; name: string }>).map((row) => [row.name, row.id]),
	)
	const grouped = new Map<string, BroughtPerson>()
	for (const entry of entries) {
		for (const name of entry.names) {
			const person = grouped.get(name) ?? { name, characterId: existing.get(name) ?? null, eventCount: 0, firstYear: null, lastYear: null }
			person.eventCount += 1
			person.firstYear = person.firstYear === null ? entry.year : Math.min(person.firstYear, entry.year)
			person.lastYear = person.lastYear === null ? entry.year : Math.max(person.lastYear, entry.year)
			grouped.set(name, person)
		}
	}
	return [...grouped.values()]
		.sort((a, b) => b.eventCount - a.eventCount || (a.firstYear ?? 0) - (b.firstYear ?? 0) || a.name.localeCompare(b.name, 'zh'))
		// 预览换简体字形即可；跨表匹配靠 characterId，人名入库仍是繁体。
		.map((person) => ({ ...person, name: toSimplified(person.name) }))
}

/** 已采用事件回读史料人名：键为 source_key（corpus:…），值为该条记事抽出的人名，用于把人名带成人物。 */
export function corpusNamesByEntryKeys(keys: string[]): Map<string, string[]> {
	const stripped = [...new Set(keys.map((key) => key.replace(/^corpus:/, '')).filter(Boolean))]
	const names = new Map<string, string[]>()
	if (!stripped.length) return names
	const placeholders = stripped.map(() => '?').join(',')
	const rows = db
		.prepare(`SELECT entry_key AS key, name FROM corpus_entry_person WHERE entry_key IN (${placeholders}) ORDER BY entry_key, name`)
		.all(...stripped) as Array<{ key: string; name: string }>
	for (const row of rows) {
		const list = names.get(row.key) ?? []
		if (!list.includes(row.name)) list.push(row.name)
		names.set(row.key, list)
	}
	return names
}
