import 'server-only'

import { logAiCall } from '@/lib/ai-call-log.mjs'
import OpenAI from 'openai'
import { BAILIAN_MODELS, getBailianConfiguration, type BailianModelId } from '@/lib/bailian'
import { billingMode } from '@/lib/bailian-endpoint.mjs'
import { db } from '@/lib/db'
import { astronomicalToHistorical } from '@/lib/history-time'
import { eventBroughtPersons, type EventPerson } from '@/lib/event-persons'
import { readStoryArc } from '@/lib/story-arc'

// 人物性格与精神风貌的批量生成：输入只有已采用事件的证据原文与品性线索，模型只负责把这些线索组织成连贯描述。
// 外发是显式动作（与剧情提案、章纲同一口径：请求内确认，或项目已长期同意）；未命中的姓名一律丢弃，写库标 profile_source='model' 等待作者核对。

export const profileModelId = 'qwen3.8-flash' as BailianModelId
// 每批人物数与外发字数共同受限：输出约 360 token/人，8 人一批留足 JSON 收尾余量，不会被 max_tokens 截断。
export const profileBatchSize = 8
export const profileBatchChars = 12000
export const profileBatchConcurrency = 3
export const profileMaxOutputTokens = 4000

export class ProfileError extends Error {
	readonly status: number
	constructor(message: string, status = 502) {
		super(message)
		this.status = status
	}
}

export type ProfileEstimate = {
	billingMode: string
	modelId: string
	batches: number
	inputTokenAllowance: number
	maxOutputTokens: number
	tokenAllowance: number
	ceilingCny: number | null
}

export type ProfileSubject = {
	name: string
	/** 带出该人物的已采用事件（标题＋证据原文＋品性线索），最多 8 条。 */
	events: Array<{ id: string; title: string; year: number; evidence: string; cues: string[]; reveal: string }>
}

/** 一批的外发上下文：事件在批内去重编号，人物只引用编号，同一条记事不重复发送。 */
export type ProfileBatch = {
	events: Array<{ id: string; title: string; year: number; evidence: string; cues: string[]; reveal: string }>
	persons: Array<{ name: string; events: string[] }>
	storyArc?: { brief: string; nodes: Array<{ title: string; connection: string; persons: string[] }> }
}

/** 只送本机已核对过的内容：人名、事件标题、纪年、证据原文与品性线索，不带作品名之外的其它资料。 */
export function profileSubjects(persons: EventPerson[], names?: string[]): ProfileSubject[] {
	const wanted = names?.length ? new Set(names) : null
	return persons
		.filter((person) => person.selected === 1 && (!wanted || wanted.has(person.name)))
		.map((person) => ({
			name: person.name,
			events: person.events.slice(0, 8).map((event) => ({
				id: event.id,
				title: event.title.slice(0, 120),
				year: astronomicalToHistorical(event.start),
				evidence: event.evidence.slice(0, 900),
				cues: event.cues.map((cue) => `${cue.kind}「${cue.word}」`).slice(0, 8),
				reveal: event.reveal.slice(0, 600),
			})),
		}))
		.filter((subject) => subject.events.length)
}

/** 规划批次：按首个事件排序让共享记事的人物落在同一批，再按人数与字数上限贪心切分。 */
export function planProfileBatches(subjects: ProfileSubject[]): ProfileBatch[] {
	const ordered = [...subjects].sort((a, b) => a.events[0].year - b.events[0].year || a.events[0].id.localeCompare(b.events[0].id))
	const batches: ProfileBatch[] = []
	let current: ProfileBatch = { events: [], persons: [] }
	let chars = 0
	let keys = new Map<string, string>()
	for (const subject of ordered) {
		const fresh = subject.events.filter((event) => !keys.has(event.id))
		const added = JSON.stringify(fresh).length + subject.name.length + 40
		if (current.persons.length && (current.persons.length >= profileBatchSize || chars + added > profileBatchChars)) {
			batches.push(current)
			current = { events: [], persons: [] }
			chars = 0
			keys = new Map()
		}
		const refs = subject.events.map((event) => {
			let key = keys.get(event.id)
			if (!key) {
				key = `E${keys.size + 1}`
				keys.set(event.id, key)
				current.events.push({ ...event, id: key })
				chars += JSON.stringify(event).length
			}
			return key
		})
		current.persons.push({ name: subject.name, events: refs })
		chars += subject.name.length + 40
	}
	if (current.persons.length) batches.push(current)
	return batches
}

export const profileSystemPrompt = `你是历史题材长篇小说的人物设定助手。用户给出一批本机史料记事 events（已核对的原文与品性线索，各有编号）和若干人物 persons（events 字段列出该人物参与的记事编号）。
只为这些人物归纳「性格」与「精神风貌」两项描述，作为作者的待核初稿。
要求：
1. 每位人物只依据其编号对应的记事，不得引入记事之外的史实，不得虚构生平；证据不足时写「史料未足」并说明缺什么。
2. 性格写稳定的行事倾向；精神风貌写气度、节操与时代气质，两者不重复。
3. 每位人物各 60 至 160 字，陈述句，不用条目符号，不写成评语堆砌。若有 storyArc，以人物在冲突中的选择推导受压时的行为倾向，注明「小说演绎」与关联节点。
4. 严格只输出 JSON：{"persons":[{"name":"…","personality":"…","temperament":"…"}]}， persons 数量与输入人物数一致，name 原样返回。`.trim()

export function profileBatches(projectId: string, names?: string[]): ProfileBatch[] {
	const arc = readStoryArc(projectId)
	const people = eventBroughtPersons(projectId)
	if (!arc) return planProfileBatches(profileSubjects(people, names))
	const roster = people.filter((person) => person.selected && (!names?.length || names.includes(person.name)) &&
		arc.nodes.some((node) => node.personIds.includes(person.id)))
	const linked = new Set(arc.nodes.flatMap((node) => node.eventId ? [node.eventId] : []))
	const batches: ProfileBatch[] = []
	for (let start = 0; start < roster.length; start += 3) {
		const group = roster.slice(start, start + 3)
		const scoped = group.map((person) => ({ ...person, events: person.events.filter((event) => linked.has(event.id)).slice(0, 2) }))
		const [batch] = planProfileBatches(profileSubjects(scoped))
		const cast = batch?.persons ?? []
		for (const person of group) {
			if (!cast.some((item) => item.name === person.name)) cast.push({ name: person.name, events: [] })
		}
		batches.push({
			events: batch?.events ?? [], persons: cast,
			storyArc: { brief: arc.brief, nodes: arc.nodes.flatMap((node) => {
				const persons = group.filter((person) => node.personIds.includes(person.id)).map((person) => person.name)
				return persons.length ? [{ title: node.title, connection: node.connection.slice(0, 300), persons }] : []
			}).slice(0, 12) },
		})
	}
	return batches
}

function batchEstimate(batch: ProfileBatch, mode: string, modelId: BailianModelId): Omit<ProfileEstimate, 'batches'> {
	const prices = BAILIAN_MODELS[modelId] ?? BAILIAN_MODELS[profileModelId]
	const maxOutputTokens = Math.min(profileMaxOutputTokens, 400 + batch.persons.length * 360)
	const inputTokenAllowance = Buffer.byteLength(profileSystemPrompt + JSON.stringify(batch), 'utf8') + 1024
	return {
		billingMode: mode,
		modelId,
		inputTokenAllowance,
		maxOutputTokens,
		tokenAllowance: inputTokenAllowance + maxOutputTokens,
		ceilingCny:
			mode === 'token-plan' ? null : (inputTokenAllowance * prices.inputPricePerMillion + maxOutputTokens * prices.outputPricePerMillion) / 1_000_000,
	}
}

export function profileEstimateFor(batches: ProfileBatch[], mode: string, modelId: BailianModelId): ProfileEstimate {
	const parts = batches.map((batch) => batchEstimate(batch, mode, modelId))
	const sum = (pick: (part: Omit<ProfileEstimate, 'batches'>) => number) => parts.reduce((total, part) => total + pick(part), 0)
	return {
		billingMode: mode,
		modelId,
		batches: batches.length,
		inputTokenAllowance: sum((part) => part.inputTokenAllowance),
		maxOutputTokens: sum((part) => part.maxOutputTokens),
		tokenAllowance: sum((part) => part.tokenAllowance),
		ceilingCny: mode === 'token-plan' ? null : sum((part) => part.ceilingCny ?? 0),
	}
}

/** 外发清单：不发请求，只算出会被送出去的人物、批次与字数，供作者确认。 */
export function profilePreview(projectId: string, names?: string[]) {
	const batches = profileBatches(projectId, names)
	const configuration = getBailianConfiguration()
	const modelId = configuration?.fastModel ?? profileModelId
	return {
		blocked: profilesBlockedReason(projectId),
		count: batches.reduce((sum, batch) => sum + batch.persons.length, 0),
		names: batches.flatMap((batch) => batch.persons.map((person) => person.name)),
		eventCount: batches.reduce((sum, batch) => sum + batch.events.length, 0),
		batches: batches.length,
		characters: batches.reduce((sum, batch) => sum + [...JSON.stringify(batch)].length, 0),
		model: modelId,
		estimate: profileEstimateFor(batches, billingMode(configuration?.baseURL ?? process.env.BAILIAN_BASE_URL), modelId),
	}
}

export function profilesBlockedReason(projectId: string): string | null {
	if (!getBailianConfiguration()) return '未配置百炼 API Key，无法调用模型。'
	if (!profileSubjects(eventBroughtPersons(projectId)).length) return '请先在「事件」页采用事件带出人物，再配置性格与风貌。'
	return null
}

function parseModelJson(raw: string): unknown {
	const start = raw.indexOf('{')
	const end = raw.lastIndexOf('}')
	if (start < 0 || end <= start) throw new ProfileError('模型未返回可解析的人物设定 JSON。')
	try {
		return JSON.parse(raw.slice(start, end + 1)) as unknown
	} catch {
		throw new ProfileError('模型未返回可解析的人物设定 JSON。')
	}
}

export type ProfileDraft = { name: string; personality: string; temperament: string }

function sanitizeDrafts(raw: unknown, known: Set<string>): ProfileDraft[] {
	const source = (raw ?? {}) as Record<string, unknown>
	if (!Array.isArray(source.persons)) return []
	const drafts: ProfileDraft[] = []
	for (const item of source.persons as unknown[]) {
		const entry = (item ?? {}) as Record<string, unknown>
		const name = String(entry.name ?? '').trim()
		const personality = String(entry.personality ?? '').trim().slice(0, 4000)
		const temperament = String(entry.temperament ?? '').trim().slice(0, 4000)
		// 模型改写过的姓名不认，避免写进对不上号的人物档案。
		if (!name || !known.has(name) || !personality) continue
		drafts.push({ name, personality, temperament })
	}
	return drafts
}

export type ProfileGeneration = {
	generated: ProfileDraft[]
	missing: string[]
	/** 失败批次的说明；其余批次已照常返回并落库。 */
	failures: string[]
	usage: { promptTokens: number | null; completionTokens: number | null } | null
	requestIds: string[]
	estimate: ProfileEstimate
}

/** 分批生成：每批独立请求、独立解析，onBatch 让调用方逐批落库，某一批失败不连累已完成的批次。 */
export async function generatePersonProfiles(
	projectId: string,
	names: string[] | undefined,
	onBatch: (drafts: ProfileDraft[]) => void = () => {},
): Promise<ProfileGeneration> {
	const blocked = profilesBlockedReason(projectId)
	if (blocked) throw new ProfileError(blocked, 400)
	const batches = profileBatches(projectId, names)
	if (!batches.length) throw new ProfileError('所选人物没有可用的已采用事件，无法生成。', 400)
	const configuration = getBailianConfiguration()!
	const modelId = configuration.fastModel
	const estimate = profileEstimateFor(batches, configuration.billingMode, modelId)
	const client = new OpenAI({ apiKey: configuration.apiKey, baseURL: configuration.baseURL, maxRetries: 0, timeout: 300_000 })
	const generated: ProfileDraft[] = []
	const failures: string[] = []
	const requestIds: string[] = []
	let promptTokens = 0
	let completionTokens = 0
	let usageSeen = false

	const run = async (batch: ProfileBatch, index: number) => {
		const label = `第 ${index + 1}/${batches.length} 批（${batch.persons.map((person) => person.name).join('、')}）`
		const known = new Set(batch.persons.map((person) => person.name))
		try {
			const completion = await logAiCall(db, { projectId, purpose: '生成人物性格与风貌', detail: label, apiKey: configuration.apiKey }, {
				model: modelId,
				messages: [
					{ role: 'system', content: profileSystemPrompt },
					{ role: 'user', content: JSON.stringify(batch) },
				],
				max_tokens: batchEstimate(batch, configuration.billingMode, modelId).maxOutputTokens,
				temperature: 0.4,
				response_format: { type: 'json_object' },
				enable_thinking: false,
			} as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & { enable_thinking: boolean }, (params) => client.chat.completions.create(params))
			if (completion.id) requestIds.push(completion.id)
			if (completion.usage) {
				usageSeen = true
				promptTokens += completion.usage.prompt_tokens ?? 0
				completionTokens += completion.usage.completion_tokens ?? 0
			}
			const drafts = sanitizeDrafts(parseModelJson(completion.choices[0]?.message?.content ?? ''), known)
			onBatch(drafts)
			generated.push(...drafts)
		} catch (error) {
			const reason =
				error instanceof OpenAI.APIError ? (error.status ? `HTTP ${error.status}` : `连接失败（${error.message}）`) : error instanceof ProfileError ? error.message : '请求状态未知，请核对百炼请求记录'
			failures.push(`${label}：${reason}`)
		}
	}

	// ponytail: 固定并发 3 的简单任务池，批次再多也只是排队，够用。
	let next = 0
	await Promise.all(
		Array.from({ length: Math.min(profileBatchConcurrency, batches.length) }, async () => {
			while (next < batches.length) {
				const index = next++
				await run(batches[index], index)
			}
		}),
	)
	if (!generated.length && failures.length) throw new ProfileError(`人物设定生成失败，未写入任何人物：${failures.join('；')}`, 502)
	const all = batches.flatMap((batch) => batch.persons.map((person) => person.name))
	return {
		generated,
		missing: all.filter((name) => !generated.some((draft) => draft.name === name)),
		failures,
		usage: usageSeen ? { promptTokens, completionTokens } : null,
		requestIds,
		estimate,
	}
}

/** 模型稿落库：只覆盖还没有人工定稿的人物（profile_source 为空或 model），作者写过的不动。 */
export function saveModelProfiles(projectId: string, drafts: ProfileDraft[], reviewStatus = 'auto') {
	const now = new Date().toISOString()
	const preserveConfirmed = Boolean(readStoryArc(projectId))
	let written = 0
	const skipped: string[] = []
	db.transaction(() => {
		for (const draft of drafts) {
			const person = db.prepare('SELECT id, profile_source AS profileSource, review_status AS reviewStatus FROM characters WHERE project_id = ? AND name = ?').get(projectId, draft.name) as
				| { id: string; profileSource: string; reviewStatus: string }
				| undefined
			if (!person) {
				skipped.push(draft.name)
				continue
			}
			if (person.profileSource === 'manual' || (preserveConfirmed && person.profileSource && person.reviewStatus === 'confirmed')) {
				skipped.push(draft.name)
				continue
			}
			db.prepare("UPDATE characters SET personality = ?, temperament = ?, profile_source = 'model', review_status = ? WHERE id = ?").run(
				draft.personality,
				draft.temperament,
				reviewStatus,
				person.id,
			)
			written += 1
		}
		db.prepare('UPDATE projects SET version = version + 1, updated_at = ? WHERE id = ?').run(now, projectId)
	})()
	return { written, skipped }
}
