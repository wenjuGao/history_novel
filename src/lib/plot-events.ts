import 'server-only'

import { db } from '@/lib/db'
import { astronomicalToHistorical, historicalToAstronomical, overlaps } from '@/lib/history-time'
import { activeReferenceSpec } from '@/lib/reference-spec'
import { toSimplified } from './text-simplified.mjs'
import type { GenerationContext } from '@/lib/story-plan'
import { volumeRanges, type VolumePlan } from './volume-plan'
import { readStoryArc } from '@/lib/story-arc'

export type RevealCue = { kind: string; word: string; span: string }

export type PlotEvent = {
	id: string | null
	sourceKey: string | null
	title: string
	summary: string
	/** 该事件体现的人物性格与精神风貌；由品性线索落底，作者可改写。 */
	reveal: string
	cues: RevealCue[]
	kind: 'historical' | 'fiction'
	status: 'candidate' | 'adopted' | 'rejected'
	origin: 'derived' | 'manual'
	/** 旧派生事件缺少人工确认记录时为 true：未复核前不得用于新章纲与正文。 */
	needsReview: boolean
	documentId: string | null
	documentTitle: string | null
	evidence: string
	region: string
	start: number
	end: number
	participants: Array<{ id: string; name: string; participation: string }>
}

type EventRow = {
	id: string | null
	source_key: string | null
	title: string
	summary: string
	kind: string
	status: string
	origin: string
	needs_review: number
	document_id: string | null
	document_title: string | null
	evidence: string
	region: string
	start_year: number
	end_year: number
	reveal?: string
	reveal_cues?: string
	/** 该事件所取自的本机记事原文与白话译文，只在按 source_key 连上史料时存在。 */
	source_text?: string | null
	source_modern?: string | null
}

const maxEvidence = 60

function parseCues(value: string | undefined): RevealCue[] {
	try {
		const parsed = JSON.parse(value ?? '[]')
		if (!Array.isArray(parsed)) return []
		return parsed
			.filter((cue) => cue && typeof cue.word === 'string' && typeof cue.kind === 'string')
			.slice(0, 6)
			.map((cue) => ({ kind: String(cue.kind).slice(0, 12), word: String(cue.word).slice(0, 40), span: String(cue.span ?? '').slice(0, 160) }))
	} catch {
		return []
	}
}

function participantRows(eventIds: string[]) {
	if (!eventIds.length) return new Map<string, Array<{ id: string; name: string; participation: string }>>()
	const placeholders = eventIds.map(() => '?').join(',')
	const rows = db
		.prepare(
			`SELECT p.event_id AS eventId, c.id, c.name, p.participation
			 FROM plot_event_participants p JOIN characters c ON c.id = p.character_id
			 WHERE p.event_id IN (${placeholders}) ORDER BY c.name`,
		)
		.all(...eventIds) as Array<{ eventId: string; id: string; name: string; participation: string }>
	const grouped = new Map<string, Array<{ id: string; name: string; participation: string }>>()
	for (const row of rows) {
		const list = grouped.get(row.eventId) ?? []
		list.push({ id: row.id, name: row.name, participation: row.participation })
		grouped.set(row.eventId, list)
	}
	return grouped
}

function toEvent(row: EventRow, participants: Array<{ id: string; name: string; participation: string }>): PlotEvent {
	const modern = toSimplified(row.source_modern ?? '')
	// 简介仍是这条史料原文的照抄时才换成白话译文；作者改写过的简介一个字都不动。
	const verbatim = Boolean(modern) && row.summary === (row.source_text ?? '')
	return {
		id: row.id,
		sourceKey: row.source_key,
		// 史料人名与线索按繁体入库，展示统一转简体。
		title: toSimplified(row.title),
		summary: verbatim ? modern : toSimplified(row.summary),
		reveal: toSimplified(row.reveal ?? ''),
		cues: parseCues(row.reveal_cues).map((cue) => ({ kind: cue.kind, word: toSimplified(cue.word), span: toSimplified(cue.span) })),
		kind: row.kind === 'fiction' ? 'fiction' : 'historical',
		status: (row.status as PlotEvent['status']) ?? 'candidate',
		origin: (row.origin as PlotEvent['origin']) ?? 'manual',
		needsReview: row.needs_review === 1,
		documentId: row.document_id,
		documentTitle: row.document_title,
		evidence: row.evidence,
		region: row.region,
		start: astronomicalToHistorical(row.start_year),
		end: astronomicalToHistorical(row.end_year),
		participants: participants.map((person) => ({ ...person, name: toSimplified(person.name) })),
	}
}

export function storedEvents(projectId: string): PlotEvent[] {
	const rows = db
		.prepare(
			`SELECT e.id, e.source_key, e.title, e.summary, e.kind, e.status, e.origin, e.needs_review, e.document_id,
				d.title AS document_title, e.evidence, e.region, e.start_year, e.end_year, e.reveal, e.reveal_cues,
				ce.text AS source_text, ce.text_modern AS source_modern
			 FROM plot_events e LEFT JOIN documents d ON d.id = e.document_id
			 LEFT JOIN corpus_entry ce ON e.source_key LIKE 'corpus:%' AND ce.entry_key = SUBSTR(e.source_key, 8)
			 WHERE e.project_id = ? ORDER BY e.start_year, e.created_at`,
		)
		.all(projectId) as EventRow[]
	const grouped = participantRows(rows.map((row) => row.id!))
	return rows.map((row) => toEvent(row, grouped.get(row.id!) ?? []))
}

// Candidates are computed from the confirmed activity and relation evidence rather than stored,
// so a corrected source record is reflected immediately instead of needing a re-sync.
export function derivedCandidates(projectId: string): PlotEvent[] {
	const activities = db
		.prepare(
			`SELECT c.id AS character_id, c.name, c.evidence, c.document_id, d.title AS document_title,
				a.start_year, a.end_year, a.region
			 FROM characters c
			 JOIN character_activity a ON a.character_id = c.id
			 LEFT JOIN documents d ON d.id = c.document_id
			 WHERE c.project_id = ? ORDER BY a.start_year, c.name`,
		)
		.all(projectId) as Array<{
		character_id: string
		name: string
		evidence: string
		document_id: string
		document_title: string | null
		start_year: number
		end_year: number
		region: string
	}>

	const relations = db
		.prepare(
			`SELECT r.id AS relation_id, r.label, r.evidence, r.document_id, d.title AS document_title,
				r.start_year, r.end_year, f.name AS from_name, t.name AS to_name, f.id AS from_id, t.id AS to_id
			 FROM historical_relations r
			 JOIN characters f ON f.id = r.from_id
			 JOIN characters t ON t.id = r.to_id
			 LEFT JOIN documents d ON d.id = r.document_id
			 WHERE r.project_id = ? AND r.review_status = 'confirmed' AND r.start_year IS NOT NULL
			 ORDER BY r.start_year, r.label`,
		)
		.all(projectId) as Array<{
		relation_id: string
		label: string
		evidence: string
		document_id: string
		document_title: string | null
		start_year: number
		end_year: number
		from_name: string
		to_name: string
		from_id: string
		to_id: string
	}>

	const scopeRegion =
		(db.prepare('SELECT region FROM project_scope WHERE project_id = ?').get(projectId) as { region: string } | undefined)?.region ?? ''

	const candidates: PlotEvent[] = [
		...activities.map((item) =>
			toEvent(
				{
					id: null,
					source_key: `activity:${item.character_id}`,
					title: `${item.name}在${item.region}的活动`,
					summary: item.evidence.slice(0, 200),
					kind: 'historical',
					status: 'candidate',
					origin: 'derived',
					needs_review: 0,
					document_id: item.document_id,
					document_title: item.document_title,
					evidence: item.evidence,
					region: item.region,
					start_year: item.start_year,
					end_year: item.end_year,
				},
				[{ id: item.character_id, name: item.name, participation: '出席' }],
			),
		),
		...relations.map((item) =>
			toEvent(
				{
					id: null,
					source_key: `relation:${item.relation_id}`,
					title: `${item.from_name}与${item.to_name}：${item.label}`,
					summary: item.evidence.slice(0, 200),
					kind: 'historical',
					status: 'candidate',
					origin: 'derived',
					needs_review: 0,
					document_id: item.document_id,
					document_title: item.document_title,
					evidence: item.evidence,
					region: scopeRegion,
					start_year: item.start_year,
					end_year: item.end_year,
				},
				[
					{ id: item.from_id, name: item.from_name, participation: '出席' },
					{ id: item.to_id, name: item.to_name, participation: '出席' },
				],
			),
		),
	]

	const claimed = new Set(storedEvents(projectId).map((event) => event.sourceKey).filter(Boolean))
	return candidates.filter((candidate) => !claimed.has(candidate.sourceKey))
}

export type OutlineEvidence = { id: string; event: PlotEvent }

/** 可作依据的已采用历史事件（带原文证据、已人工核对），按年代排列；未受入请求上限影响的全量。 */
export function adoptedEvidenceEvents(projectId: string): PlotEvent[] {
	return storedEvents(projectId).filter(
		(event) => event.status === 'adopted' && event.kind === 'historical' && event.evidence.trim() && !event.needsReview,
	)
}

// 超出上限时按年代均匀取样，始终保留最早与最晚一条：截成「最早 N 条」会让后半程完全没有依据可引。
function spreadToLimit(events: PlotEvent[], limit: number): PlotEvent[] {
	if (events.length <= limit) return events
	const span = events.length - 1
	const taken = new Set<number>()
	for (let index = 0; index < limit; index += 1) taken.add(Math.round((index * span) / (limit - 1)))
	return [...taken].sort((left, right) => left - right).map((index) => events[index]!)
}

/** 作者为「本段」录入的方向文本上限；与提案字段同量级，够写清一段故事的走向。 */
export const proposalBriefCap = 2000

export type ProposalWindow = { startYear: number; endYear: number }

/**
 * 本段区间（REQ-067）：提案与后续章纲、正文只依据落在这段内的已采用事件。
 * 库里存天文纪年，读出换成历史纪年，和 projectScope 同一口径；未设区间即全量事件。
 * 已完结作品沿用已保存的区间，只是不再允许改动——切换状态不会让已选定提案凭空过期。
 */
export function proposalWindow(projectId: string): ProposalWindow | null {
	const row = db.prepare('SELECT start_year, end_year FROM proposal_window WHERE project_id = ?').get(projectId) as
		| { start_year: number | null; end_year: number | null }
		| undefined
	if (!row || row.start_year === null || row.end_year === null) return null
	return { startYear: astronomicalToHistorical(row.start_year), endYear: astronomicalToHistorical(row.end_year) }
}

/** 生成本段提案时作者录入的方向；未录入为空串。 */
export function proposalBrief(projectId: string): string {
	const row = db.prepare('SELECT brief FROM proposal_window WHERE project_id = ?').get(projectId) as { brief: string | null } | undefined
	return (row?.brief ?? '').trim()
}

/**
 * 保存本段设定：起止同时显式传 null 即恢复「全部已采用事件」；两个年份键都缺席则沿用已保存区间
 * （只改录入内容时不会把作者的区间清掉）。录入键缺席保留原录入。
 * 校验历史纪年非零、起不晚于止，且与第 01 步范围有交集。允许先构思没有史料的区间。
 */
export function saveProposalWindow(
	projectId: string,
	input: { startYear?: number | null; endYear?: number | null; brief?: string | null },
): { window: ProposalWindow | null; brief: string; events: number } {
	const hasStart = input.startYear !== null && input.startYear !== undefined
	const hasEnd = input.endYear !== null && input.endYear !== undefined
	if (hasStart !== hasEnd) throw new Error('本段起始与结束年份需同时填写，或同时留空以恢复全部事件。')
	const scope = projectScope(projectId)
	let window: ProposalWindow | null = null
	if (hasStart && hasEnd) {
		if (!scope) throw new Error('请先在第 01 步设定历史范围。')
		if (input.startYear! > input.endYear!) throw new Error('本段起始年份不能晚于结束年份。')
		if (!overlaps(input.startYear!, input.endYear!, scope.startYear, scope.endYear)) {
			throw new Error(`本段需与当前历史范围（${scope.startYear} 至 ${scope.endYear} 年）重叠。`)
		}
		window = { startYear: input.startYear!, endYear: input.endYear! }
	} else if (input.startYear === undefined && input.endYear === undefined) {
		window = proposalWindow(projectId)
	}
	const briefProvided = input.brief !== null && input.brief !== undefined
	const brief = briefProvided ? (input.brief ?? '').trim().slice(0, proposalBriefCap) : proposalBrief(projectId)
	db.prepare(
		`INSERT INTO proposal_window (project_id, start_year, end_year, brief, updated_at) VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(project_id) DO UPDATE SET start_year = excluded.start_year, end_year = excluded.end_year, brief = excluded.brief, updated_at = excluded.updated_at`,
	).run(
		projectId,
		window ? historicalToAstronomical(window.startYear) : null,
		window ? historicalToAstronomical(window.endYear) : null,
		brief,
		new Date().toISOString(),
	)
	return { window, brief: proposalBrief(projectId), events: outlineEvidence(projectId).length }
}

// 读操作不落库。产生提案或保存章纲时固定已展示的编号，后补较早年份的事件也不会挤掉旧编号。
export function outlineEvidence(projectId: string): OutlineEvidence[] {
	const arc = readStoryArc(projectId)
	const window = proposalWindow(projectId)
	const source = adoptedEvidenceEvents(projectId)
	const assigned = db.prepare('SELECT event_id, number FROM evidence_numbers WHERE project_id = ? AND segment = ?')
		.all(projectId, JSON.stringify(window)) as Array<{event_id:string; number:number}>
	const numbers = new Map(assigned.map(row => [row.event_id,row.number]))
	let next = assigned.reduce((n,row) => Math.max(n,row.number),0)
	const settings = readVolumes(projectId)
	const levels = settings.levels
	const linked = new Set(settings.volumes.flatMap(v=>v.materials ?? []))
	const ids = new Set(arc?.nodes.flatMap(node => node.eventId ? [node.eventId] : []) ?? [])
	const byId = new Map(source.map(event => [event.id,event]))
	if ([...ids].some(id => !byId.has(id))) return []
	const available = source.filter(event => !window || overlaps(event.start,event.end,window.startYear,window.endYear))
	// 已选提案引用过的史料继续可查。未加入脉络的引用只提供依据，不强制安排情节。
	const selected = db.prepare("SELECT evidence_json FROM plot_proposals WHERE project_id = ? AND status = 'selected' AND input_hash LIKE 'v2-%'").get(projectId) as {evidence_json:string} | undefined
	const cited = new Set<string>(selected ? JSON.parse(selected.evidence_json) : [])
	const required = available.filter(event => linked.has(event.id!) || levels[event.id!] === '核心' || cited.has('E' + numbers.get(event.id!)))
	let events = available
	if (arc?.nodes.length) {
		events = [...ids].map(id => byId.get(id)!)
		events.push(...required.filter(event => !ids.has(event.id!)))
	} else if (available.length > maxEvidence && required.length) {
		const priority = new Set(required)
		const others = available.filter(event => !priority.has(event))
		const remaining = maxEvidence - required.length
		const extra = remaining <= 1 ? others.slice(0, Math.max(0,remaining)) : spreadToLimit(others,remaining)
		const include = new Set([...required, ...extra])
		events = available.filter(event => include.has(event))
	}
	return spreadToLimit(events, maxEvidence).map(event => ({id: 'E' + (numbers.get(event.id!) ?? ++next), event}))
}

export function pinEvidenceNumbers(projectId: string) {
	const segment = JSON.stringify(proposalWindow(projectId))
	const insert = db.prepare('INSERT OR IGNORE INTO evidence_numbers (project_id,segment,event_id,number) VALUES (?,?,?,?)')
	for (const {id,event} of outlineEvidence(projectId)) insert.run(projectId,segment,event.id,Number(id.slice(1)))
}

/** 章纲一次请求最多带走的证据条数；容量校验据此区分「全量」与「实际入请求」。 */
export const outlineEvidenceCap = maxEvidence

export function projectScope(projectId: string) {
	const row = db.prepare('SELECT start_year, end_year, region FROM project_scope WHERE project_id = ?').get(projectId) as
		| { start_year: number; end_year: number; region: string }
		| undefined
	if (!row) return null
	return {
		startYear: astronomicalToHistorical(row.start_year),
		endYear: astronomicalToHistorical(row.end_year),
		region: row.region,
		regions: row.region
			.split(/[、,，]/)
			.map((item) => item.trim())
			.filter(Boolean),
	}
}

export function readVolumes(projectId: string): VolumePlan {
	const row = db.prepare('SELECT content, revision FROM volume_plans WHERE project_id = ?').get(projectId) as {content: string; revision: number} | undefined
	return row ? { ...JSON.parse(row.content), revision: row.revision } : { revision: 0, mode: '历史演义', volumes: [], levels: {} }
}

export function buildGenerationContext(projectId: string): GenerationContext | null {
	const scope = projectScope(projectId)
	if (!scope) return null
	const evidence = outlineEvidence(projectId)
	const arc = readStoryArc(projectId)
	if (!evidence.length && arc?.nodes.some(node => node.eventId)) return null

	const events = storedEvents(projectId)
	const adopted = events.filter((event) => event.status === 'adopted')
	const fictionEvents = arc?.nodes.length ? [] : adopted.filter((event) => event.kind === 'fiction')
	const people = db
		.prepare('SELECT id, name FROM characters WHERE project_id = ? AND selected = 1 ORDER BY created_at').all(projectId) as Array<{
		id: string
		name: string
	}>
	const arcPersonIds = new Set(arc?.nodes.flatMap((node) => node.personIds) ?? [])
	const plan = readVolumes(projectId)
	if ([...arcPersonIds].some(id => !people.some(p => p.id === id))) return null
	const cast = arcPersonIds.size ? people.filter(p => arcPersonIds.has(p.id) || plan.levels[p.id] === '核心' || plan.volumes.some(v=>v.materials?.includes(p.id))) : people
	const castNames = new Set(cast.map((person) => person.name))
	const relations = db
		.prepare(
			`SELECT r.label, r.start_year, r.end_year, f.name AS from_name, t.name AS to_name
			 FROM historical_relations r JOIN characters f ON f.id = r.from_id JOIN characters t ON t.id = r.to_id
			 WHERE r.project_id = ? AND r.review_status = 'confirmed' AND r.start_year IS NOT NULL
			 ORDER BY r.start_year`,
		)
		.all(projectId) as Array<{ label: string; start_year: number; end_year: number; from_name: string; to_name: string }>
	const fictionSettings = db
		.prepare('SELECT kind, title FROM fiction_settings WHERE project_id = ? ORDER BY updated_at DESC').all(projectId) as Array<{
		kind: string
		title: string
	}>
	const reference = activeReferenceSpec(projectId)
	const pinnedReference = reference?.version ? reference : null

	const associationPreview = relations
		.filter((item) => astronomicalToHistorical(item.end_year) >= scope.startYear && astronomicalToHistorical(item.start_year) <= scope.endYear)
		.filter((item) => !arc?.nodes.length || (castNames.has(item.from_name) && castNames.has(item.to_name)))
		.map((item) => `${astronomicalToHistorical(item.start_year)} 年前后 ${item.from_name}与${item.to_name}：${item.label}`)
		.join('；')

	return {
		...(arc ? { storyArc: { ...arc, people: cast } } : {}),
		scope: { startYear: scope.startYear, endYear: scope.endYear, regions: scope.regions },
		reference: {
			styleChosen: Boolean(pinnedReference),
			title: pinnedReference?.series ?? '',
			coverage: pinnedReference
				? `本机已转换 ${pinnedReference.volumes} 卷，只提供抽象写作规格（${pinnedReference.methods.join('、')}），不使用小说原文`
				: '未使用参考小说',
			writingSpecification: pinnedReference?.specText ?? '',
			// 送进大纲与正文请求的是作品已确认规格版本里的抽象方法，不是小说原文（REQ-049、REQ-053）。
			originalWritingSpecification: pinnedReference?.methods ?? [],
			specSha256: pinnedReference?.specSha256 || undefined,
			specVersion: pinnedReference?.version ?? undefined,
		},
		historicalCharacters: cast.map((person) => person.name),
		associationPreview: associationPreview || '已核定关系均不在当前范围内，只作背景，不据此推断人物当面交往。',
		fiction: [
			...fictionSettings.map((item) => `${item.kind}：${item.title}`),
			...fictionEvents.map((item) => `${item.start}—${item.end} 年 ${item.title}`),
		],
		constraints: [
			...volumeRanges(plan.volumes).map(v => {
				const ids = new Set(plan.volumes[v.volume-1].materials ?? [])
				const linked = [...cast.filter(p=>ids.has(p.id)).map(p=>p.name), ...evidence.filter(e=>ids.has(e.event.id!)).map(e=>e.id+' '+e.event.title)]
				return `第${v.volume}卷（第${v.from}—${v.to}章）：${v.goal}` + (linked.length ? '。本卷素材：'+linked.join('、') : '')
			}),
			...cast.filter(p => plan.levels[p.id]).map(p => `${plan.levels[p.id]}人物：${p.name}`),
			...evidence.filter(e => plan.levels[e.event.id!]).map(e => `${plan.levels[e.event.id!]}事件：${e.id} ${e.event.title}`),
			'核心人物与事件纳入主线，关联素材按情节需要使用，背景仅供时代环境参考，避免逐项安排登场。',
			`只写 ${scope.startYear} 至 ${scope.endYear} 年、${scope.regions.join('、')}范围内可能发生的事件，不把未来知识赋予人物。`,
			plan.mode === '历史架空' ? '允许改变历史走向，明确标出分歧点及虚构后果，不能将改写当成史实。'
				: plan.mode === '严谨历史' ? '遵循已知人物生平和事件经过，仅在史料空白处补充合理细节。'
					: '历史演义：不改变已核定历史事件的结果与人物结局，允许虚构人物、支线和动机。',
			'对白、心理和史料未载的情节属于小说创作，只在元信息中说明，不在正文添加虚构标签。',
			'每处事实断言标注证据编号；编号不足者不作确定断言。',
		],
		evidence: evidence.map(({ id, event }) => ({
			id,
			// 来源事件 ID 让方案确认/生成前的复核门禁按身份精确匹配，不再依赖文本等值。
			sourceEventId: event.id,
			title: event.documentTitle ? `${event.documentTitle}／${event.title}` : event.title,
			revisionUrl: '',
			text: event.evidence,
			status: 'confirmed',
		})),
	}
}

export type ChapterCast = {
	/** 本章用到的人物设定：参与本章证据事件的人物，加上章纲文字里点到名的人物；没写设定的不送。 */
	characterProfiles: Array<{ name: string; personality: string; temperament: string }>
	/** 本章证据事件体现的性格与精神风貌，按证据编号对应。 */
	eventReveals: Array<{ evidenceId: string; reveal: string }>
}

/** 正文按需加载：只在生成某一章时，按该章引用的证据与章纲文字取出用到的人物设定与事件风貌，其余一概不送。 */
export function chapterCast(
	projectId: string,
	chapter: { title: string; pov: string; synopsis: string; plot: string[]; fiction: string[]; endingHook: string },
	evidence: Array<{ id: string; sourceEventId?: string | null }>,
): ChapterCast {
	const eventIds = [...new Set(evidence.map((item) => item.sourceEventId).filter((id): id is string => Boolean(id)))]
	const marks = eventIds.map(() => '?').join(',')
	const participants = eventIds.length
		? new Set(
				(db.prepare(`SELECT DISTINCT character_id AS id FROM plot_event_participants WHERE event_id IN (${marks})`).all(...eventIds) as Array<{ id: string }>).map(
					(row) => row.id,
				),
			)
		: new Set<string>()
	const text = [chapter.title, chapter.pov, chapter.synopsis, ...chapter.plot, ...chapter.fiction, chapter.endingHook].join('\n')
	const people = db
		.prepare('SELECT id, name, personality, temperament FROM characters WHERE project_id = ? AND selected = 1 ORDER BY created_at')
		.all(projectId) as Array<{ id: string; name: string; personality: string | null; temperament: string | null }>
	const characterProfiles = people
		.filter((person) => (person.personality ?? '').trim() || (person.temperament ?? '').trim())
		.filter((person) => participants.has(person.id) || text.includes(person.name))
		.map((person) => ({ name: person.name, personality: (person.personality ?? '').trim().slice(0, 600), temperament: (person.temperament ?? '').trim().slice(0, 600) }))
	const reveals = eventIds.length
		? new Map(
				(db.prepare(`SELECT id, reveal FROM plot_events WHERE project_id = ? AND id IN (${marks})`).all(projectId, ...eventIds) as Array<{ id: string; reveal: string | null }>).map(
					(row) => [row.id, (row.reveal ?? '').trim()],
				),
			)
		: new Map<string, string>()
	const eventReveals = evidence
		.map((item) => ({ evidenceId: item.id, reveal: (item.sourceEventId && reveals.get(item.sourceEventId)) || '' }))
		.filter((item) => item.reveal)
		.map((item) => ({ ...item, reveal: item.reveal.slice(0, 600) }))
	return { characterProfiles, eventReveals }
}
