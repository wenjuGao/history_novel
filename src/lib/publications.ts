import 'server-only'

import { db } from './db'
import { parsePlan, readPlan, sha256 } from './story-plan'
import { PLATFORM_IDS } from './publish-platforms.mjs'

export type DetectionView = {
	suspected: number
	passed: boolean
	threshold: number
	riskLevel: string
	requestId: string | null
	detectedAt: string
}

export type PublicationView = {
	platform: string
	publishedAt: string
	url: string
	/** 确认发布后正文又有改动：发布版本与当前正文不一致。 */
	stale: boolean
}

export type ChapterOverview = {
	chapterId: string
	chapterTitle: string
	index: number
	chars: number
	contentHash: string
	detection: DetectionView | null
	publications: PublicationView[]
}

type DraftRow = { chapterId: string; chapterTitle: string; content: string; status: string }

function currentDrafts(projectId: string) {
	const row = readPlan(projectId)
	if (!row) return null
	return {
		plan: parsePlan(row),
		drafts: db
			.prepare(
				'SELECT chapter_id AS chapterId, chapter_title AS chapterTitle, content, status FROM chapter_drafts WHERE project_id = ? AND plan_version = ?',
			)
			.all(projectId, row.version) as DraftRow[],
	}
}

/** 自检与发布共用的入口：只允许已接受且有正文的章节，哈希按当前正文计算。 */
export function acceptedChapterContent(projectId: string, chapterId: string) {
	const current = currentDrafts(projectId)
	if (!current) throw new Error('作品还没有保存过章节目录。')
	const draft = current.drafts.find((item) => item.chapterId === chapterId)
	if (!draft || draft.status !== 'accepted' || !draft.content.trim()) {
		throw new Error('只有已接受且包含正文的章节才能参与发布。')
	}
	const chapter = current.plan.chapters.find((item) => item.id === chapterId)
	return {
		content: draft.content,
		title: chapter?.title || draft.chapterTitle,
		hash: sha256(draft.content),
	}
}

export function publishOverview(projectId: string) {
	const current = currentDrafts(projectId)
	if (!current) return { chapters: [] as ChapterOverview[] }

	const detections = db
		.prepare(
			'SELECT chapter_id AS chapterId, content_hash AS contentHash, suspected, passed, threshold, risk_level AS riskLevel, request_id AS requestId, detected_at AS detectedAt FROM chapter_detections WHERE project_id = ?',
		)
		.all(projectId) as Array<{
			chapterId: string
			contentHash: string
			suspected: number
			passed: number
			threshold: number
			riskLevel: string
			requestId: string | null
			detectedAt: string
		}>
	const detectionByKey = new Map(detections.map((row) => [`${row.chapterId}:${row.contentHash}`, row]))

	const publications = db
		.prepare(
			'SELECT chapter_id AS chapterId, platform, published_at AS publishedAt, url, detection_hash AS detectionHash FROM chapter_publications WHERE project_id = ?',
		)
		.all(projectId) as Array<{ chapterId: string; platform: string; publishedAt: string; url: string; detectionHash: string }>
	const publicationsByChapter = new Map<string, typeof publications>()
	for (const row of publications) {
		const list = publicationsByChapter.get(row.chapterId) ?? []
		list.push(row);
		publicationsByChapter.set(row.chapterId, list)
	}

	const chapters: ChapterOverview[] = []
	current.plan.chapters.forEach((chapter, position) => {
		const draft = current.drafts.find((item) => item.chapterId === chapter.id)
		if (!draft || draft.status !== 'accepted' || !draft.content.trim()) return
		const contentHash = sha256(draft.content)
		const detection = detectionByKey.get(`${chapter.id}:${contentHash}`)
		chapters.push({
			chapterId: chapter.id,
			chapterTitle: chapter.title || draft.chapterTitle,
			index: position + 1,
			chars: draft.content.replace(/\s/g, '').length,
			contentHash,
			detection: detection
				? {
						suspected: detection.suspected,
						passed: detection.passed === 1,
						threshold: detection.threshold,
						riskLevel: detection.riskLevel,
						requestId: detection.requestId,
						detectedAt: detection.detectedAt,
					}
				: null,
			publications: (publicationsByChapter.get(chapter.id) ?? []).map((row) => ({
				platform: row.platform,
				publishedAt: row.publishedAt,
				url: row.url,
				stale: row.detectionHash !== contentHash,
			})),
		})
	})
	return { chapters }
}

export function recordDetection(
	projectId: string,
	chapterId: string,
	hash: string,
	result: { suspected: number; passed: boolean; threshold: number; riskLevel: string; requestId: string | null; raw: unknown },
) {
	db.prepare(
		`INSERT INTO chapter_detections (project_id, chapter_id, content_hash, suspected, passed, threshold, risk_level, request_id, raw_json, detected_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(project_id, chapter_id, content_hash) DO UPDATE SET
		   suspected = excluded.suspected, passed = excluded.passed, threshold = excluded.threshold,
		   risk_level = excluded.risk_level, request_id = excluded.request_id, raw_json = excluded.raw_json,
		   detected_at = excluded.detected_at`,
	).run(
		projectId,
		chapterId,
		hash,
		result.suspected,
		result.passed ? 1 : 0,
		result.threshold,
		result.riskLevel,
		result.requestId,
		JSON.stringify(result.raw),
		new Date().toISOString(),
	)
}

function normalizeUrl(value: unknown) {
	if (value === undefined || value === null || value === '') return ''
	if (typeof value !== 'string' || value.length > 500 || /[\r\n\0]/.test(value)) throw new Error('作品链接格式无效。')
	let url: URL
	try {
		url = new URL(value.trim())
	} catch {
		throw new Error('作品链接需以 http:// 或 https:// 开头。')
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('作品链接需以 http:// 或 https:// 开头。')
	return url.toString()
}

/** 手动确认发布：必须先有与当前正文哈希一致的通过记录，检测失效则拒绝。 */
export function markPublished(projectId: string, chapterId: string, platform: string, url: unknown) {
	if (!PLATFORM_IDS.includes(platform)) throw new Error('平台不在支持列表中。')
	const normalizedUrl = normalizeUrl(url)
	const chapter = acceptedChapterContent(projectId, chapterId)
	const detection = db
		.prepare('SELECT passed FROM chapter_detections WHERE project_id = ? AND chapter_id = ? AND content_hash = ?')
		.get(projectId, chapterId, chapter.hash) as { passed: number } | undefined
	if (!detection) {
		const anyDetection = db
			.prepare('SELECT 1 FROM chapter_detections WHERE project_id = ? AND chapter_id = ? LIMIT 1')
			.get(projectId, chapterId)
		throw new Error(anyDetection ? '正文在自检后有改动，请重新运行自检。' : '本章尚未通过 AI 自检，请先运行自检再标记发布。')
	}
	if (detection.passed !== 1) throw new Error('本章最近一次自检未通过，不能标记发布。')

	const now = new Date().toISOString()
	db.prepare(
		`INSERT INTO chapter_publications (project_id, chapter_id, chapter_title, platform, detection_hash, url, published_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(project_id, chapter_id, platform) DO UPDATE SET
		   chapter_title = excluded.chapter_title, detection_hash = excluded.detection_hash,
		   url = excluded.url, published_at = excluded.published_at, updated_at = excluded.updated_at`,
	).run(projectId, chapterId, chapter.title, platform, chapter.hash, normalizedUrl, now, now)
	return { chapterId, platform, publishedAt: now, url: normalizedUrl };
}

export function withdrawPublication(projectId: string, chapterId: string, platform: string) {
	if (!PLATFORM_IDS.includes(platform)) throw new Error('平台不在支持列表中。')
	db.prepare('DELETE FROM chapter_publications WHERE project_id = ? AND chapter_id = ? AND platform = ?').run(
		projectId,
		chapterId,
		platform,
	)
}
