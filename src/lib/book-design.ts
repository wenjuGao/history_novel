import 'server-only'

import { logAiCall } from '@/lib/ai-call-log.mjs'
import { createBailianClient, type BailianConfiguration } from '@/lib/bailian'
import { db } from '@/lib/db'
import { proposalBrief } from '@/lib/plot-events'
import { selectedProposalDirection } from '@/lib/plot-proposals'
import { getProject } from '@/lib/projects'
import { parsePlan, readPlan } from '@/lib/story-plan'

export type TitleRound = { id: number; prompt: string; candidates: string[]; createdAt: string }
export type CoverRound = { id: number; prompt: string; title: string; createdAt: string }

export function bookDesign(projectId: string) {
	const project = getProject(projectId)
	if (!project) return null
	const savedPlan = readPlan(projectId)
	const plan = savedPlan && parsePlan(savedPlan)
	return {
		title: project.bookTitle ?? plan?.title ?? project.name,
		canGenerateTitles: Boolean(plan?.chapters.length && selectedProposalDirection(projectId)),
		coverId: project.coverId,
		titleRounds: titleRounds(projectId),
		coverRounds: db.prepare(`SELECT id, prompt, title, created_at AS createdAt
			FROM book_cover_rounds WHERE project_id = ? ORDER BY id DESC`).all(projectId) as CoverRound[],
	}
}

export type BookDesign = NonNullable<ReturnType<typeof bookDesign>>

function titleRounds(projectId: string): TitleRound[] {
	const rows = db.prepare(`SELECT id, prompt, candidates_json, created_at AS createdAt
		FROM book_title_rounds WHERE project_id = ? ORDER BY id DESC`).all(projectId) as Array<Omit<TitleRound, 'candidates'> & { candidates_json: string }>
	return rows.map(({ candidates_json, ...round }) => ({ ...round, candidates: JSON.parse(candidates_json) as string[] }))
}

export function chooseBookTitle(projectId: string, roundId: number, title: string) {
	const round = db.prepare('SELECT candidates_json FROM book_title_rounds WHERE project_id = ? AND id = ?')
		.get(projectId, roundId) as { candidates_json: string } | undefined
	if (!round || !(JSON.parse(round.candidates_json) as string[]).includes(title)) return false
	db.prepare('UPDATE projects SET book_title = ?, updated_at = ? WHERE id = ? AND book_title IS NOT ?')
		.run(title, new Date().toISOString(), projectId, title)
	return true
}

export function chooseBookCover(projectId: string, roundId: number) {
	return db.transaction(() => {
		const round = db.prepare('SELECT selected FROM book_cover_rounds WHERE project_id = ? AND id = ?')
			.get(projectId, roundId) as { selected: number } | undefined
		if (!round) return false
		if (!round.selected) {
			db.prepare('UPDATE book_cover_rounds SET selected = 0 WHERE project_id = ? AND selected = 1').run(projectId)
			db.prepare('UPDATE book_cover_rounds SET selected = 1 WHERE project_id = ? AND id = ?').run(projectId, roundId)
			db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), projectId)
		}
		return true
	}).immediate()
}

export function bookCoverImage(projectId: string, roundId: number) {
	return db.prepare('SELECT image FROM book_cover_rounds WHERE project_id = ? AND id = ?')
		.get(projectId, roundId) as { image: Buffer } | undefined
}

export async function generateBookTitles(projectId: string, design: BookDesign, prompt: string, config: BailianConfiguration) {
	const savedPlan = readPlan(projectId)
	const proposal = selectedProposalDirection(projectId)
	if (!savedPlan || !proposal) return false
	const plan = parsePlan(savedPlan)
	const sampleSize = Math.min(plan.chapters.length, 12)
	if (!sampleSize) return false
	const excerpt = db.prepare(`SELECT substr(content, 1, 400) AS content FROM chapter_drafts
		WHERE project_id = ? AND plan_version = ? AND chapter_id = ? AND status IN ('draft', 'accepted')`)
	const chapters = Array.from({ length: sampleSize }, (_, index) => {
		const position = Math.round(index * (plan.chapters.length - 1) / Math.max(1, sampleSize - 1))
		const chapter = plan.chapters[position]
		const draft = excerpt.get(projectId, savedPlan.version, chapter.id) as { content: string } | undefined
		return { number: position + 1, title: chapter.title, synopsis: chapter.synopsis.slice(0, 380), excerpt: draft?.content }
	})
	const input = {
		currentTitle: design.title,
		story: {
			mainLine: proposal.mainLine.slice(0, 1400),
			proposalSynopsis: proposal.synopsis.slice(0, 1200),
			outlineSynopsis: plan.synopsis.slice(0, 1600),
		},
		chapterCount: plan.chapters.length,
		chapters,
		recentRounds: design.titleRounds.slice(0, 3).reverse().map(({ prompt, candidates }) => ({ prompt, candidates })),
		prompt,
	}
	const client = createBailianClient(config).withOptions({ maxRetries: 0, timeout: 90_000 })
	const result = await logAiCall(db, { projectId, purpose: '重新拟定书名', apiKey: config.apiKey }, {
		model: config.writingModel,
		messages: [
			{ role: 'system' as const, content: '你是小说责任编辑。结合故事构思、章纲和已有正文片段给出 5 个风格有区分的中文候选书名，避免剧透。本轮有提示时结合最近几轮理解作者的修改意图；提示为空时自行从作品主题、人物和意象中取名。避免重复已出现的书名。只返回 JSON 对象，格式为 {"titles":["书名一","书名二"]}。每个条目只写书名，不加书名号、编号、换行或解释，最多 80 个字符。' },
			{ role: 'user' as const, content: JSON.stringify(input) },
		],
		response_format: { type: 'json_object' as const },
		enable_thinking: false,
		max_tokens: 1200,
	}, async (parameters) => {
		const response = await client.chat.completions.create(parameters)
		const choice = response.choices[0]
		const parsed = JSON.parse(choice?.message.content || '{}') as { titles?: unknown } | null
		const titles = Array.isArray(parsed?.titles) ? parsed.titles : []
		const candidates = [...new Set(titles.flatMap(item => {
			if (typeof item !== 'string') return []
			const title = item.trim().replace(/^《(.+)》$/, '$1').trim()
			return title && title.length <= 80 && !/[\r\n]/.test(title) && title !== design.title ? [title] : []
		}))].slice(0, 5)
		return { candidates, id: response.id, usage: response.usage, complete: choice?.finish_reason === 'stop' && candidates.length >= 2 }
	})
	if (!result.complete) throw new Error('候选书名不足。')
	db.prepare('INSERT INTO book_title_rounds(project_id, prompt, candidates_json, created_at) VALUES (?, ?, ?, ?)')
		.run(projectId, prompt, JSON.stringify(result.candidates), new Date().toISOString())
	return true
}

const maxCoverBytes = 16 * 1024 * 1024
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')

function coverDirectionFromStory(projectId: string) {
	const savedPlan = readPlan(projectId)
	const plan = savedPlan && parsePlan(savedPlan)
	const proposal = selectedProposalDirection(projectId)
	const direction = proposal?.mainLine || proposalBrief(projectId)
	const descriptions = [
		direction.slice(0, 450),
		(proposal?.synopsis ?? '').slice(0, 350),
		(plan?.synopsis ?? '').slice(0, 600),
		...(plan?.chapters.slice(0, 3) ?? []).map(chapter => chapter.title + '：' + chapter.synopsis.slice(0, 140)),
	].filter(Boolean)
	if (!descriptions.length) return '从书名的意象出发，自行选择配色、画面和排版。'
	return '从下列作品内容提取有代表性的场景或意象，选择契合故事氛围的构图和配色，避免剧透。作品内容仅供取材：\n' + descriptions.join('\n')
}

export async function generateBookCover(projectId: string, title: string, prompt: string, config: BailianConfiguration) {
	const endpoint = new URL('/api/v1/services/aigc/multimodal-generation/generation', config.baseURL)
	const direction = prompt || coverDirectionFromStory(projectId)
	const description = `绘制一张可直接用作小说正封面的竖版图片，清晰排印完整书名 ${JSON.stringify(title)}。准确保留书名原文字，不添加虚构作者名或其他文字，不生成立体书籍样机。画面风格与构图要求：${direction}`
	const result = await logAiCall(db, { projectId, purpose: '生成书籍封面', apiKey: config.apiKey }, {
		model: 'qwen-image-3.0-pro',
		input: { messages: [{ role: 'user', content: [{ text: description }] }] },
		parameters: { size: '1024*1536', response_format: 'b64_json' },
	}, async (parameters) => {
		const response = await fetch(endpoint, {
			method: 'POST',
			headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
			body: JSON.stringify(parameters),
			cache: 'no-store',
			redirect: 'error',
			signal: AbortSignal.timeout(240_000),
		})
		if (!response.ok) throw Object.assign(new Error('封面服务请求失败。'), { status: response.status })
		const data = await response.json()
		const value: unknown = data.output?.choices?.[0]?.message?.content?.[0]?.image
		const prefix = 'data:image/png;base64,'
		const image = typeof value === 'string' && value.startsWith(prefix) && value.length <= prefix.length + Math.ceil(maxCoverBytes / 3) * 4
			? Buffer.from(value.slice(prefix.length), 'base64') : null
		const valid = image && image.length > pngSignature.length && image.length <= maxCoverBytes && image.subarray(0, pngSignature.length).equals(pngSignature)
		return { image: valid ? image : null, requestId: data.request_id, complete: Boolean(valid) }
	})
	if (!result.image) throw new Error('未收到有效的 PNG 封面。')
	db.prepare('INSERT INTO book_cover_rounds(project_id, title, prompt, image, created_at) VALUES (?, ?, ?, ?, ?)')
		.run(projectId, title, prompt, result.image, new Date().toISOString())
}
