import 'server-only'

import { createHash, randomUUID } from 'node:crypto'
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { db } from './db'
import { logAiCall } from './ai-call-log.mjs'
import { getSpeechConfiguration } from './bailian'
import { speechParameters, playableAudioUrl } from './speech-endpoint.mjs'
import { NARRATION_CHUNK_LIMIT, narrationSegments, narrationText, safeStorageName } from './narration-text.mjs'
import { audioFormat, mergeAudioBuffers } from './chapter-audio-merge.mjs'

const STALE_RUNNING_MS = 300_000
const MAX_CHAPTER_CHARS = 60_000
const MAX_SEGMENTS = 400
const SEGMENT_TIMEOUT_MS = 60_000
const DOWNLOAD_TIMEOUT_MS = 60_000
const MAX_SEGMENT_BYTES = 24 * 1024 * 1024

export class ChapterAudioError extends Error {
	status: number
	constructor(message: string, status = 400) {
		super(message)
		this.status = status
	}
}

export type ChapterAudioSnapshot = {
	chapterId: string
	chapterTitle: string
	chapterNumber: number
	status: 'none' | 'queued' | 'running' | 'done' | 'failed' | 'stopped'
	totalSegments: number
	doneSegments: number
	sourceHash: string
	model: string
	voice: string
	format: string | null
	bytes: number | null
	hasAudio: boolean
	error: string | null
	updatedAt: number
}

type JobRow = {
	projectId: string
	chapterId: string
	chapterTitle: string
	chapterNumber: number
	sourceHash: string
	runId: string
	status: string
	totalSegments: number
	doneSegments: number
	model: string
	voice: string
	filePath: string | null
	format: string | null
	bytes: number | null
	error: string | null
	createdAt: number
	updatedAt: number
}

type SegmentRow = {
	position: number
	text: string
	textHash: string
	status: string
	filePath: string | null
	bytes: number | null
	error: string | null
	updatedAt: number
}

const JOB_SELECT = `SELECT project_id AS projectId, chapter_id AS chapterId, chapter_title AS chapterTitle,
	chapter_number AS chapterNumber, source_hash AS sourceHash, run_id AS runId, status,
	total_segments AS totalSegments, done_segments AS doneSegments, model, voice,
	file_path AS filePath, format, bytes, error, created_at AS createdAt, updated_at AS updatedAt
	FROM chapter_audio`

function dataRoot() {
	return process.env.HISTORY_DATA_DIR || path.join(process.cwd(), 'data', 'local')
}

function chapterDir(projectId: string, chapterId: string) {
	return path.join(dataRoot(), 'narration', safeStorageName(projectId), safeStorageName(chapterId))
}

function absolutePath(relative: string) {
	const root = path.resolve(dataRoot())
	const resolved = path.resolve(root, relative)
	if (resolved !== root && !resolved.startsWith(root + path.sep)) throw new ChapterAudioError('音频路径无效。', 400)
	return resolved
}

function segmentRelative(projectId: string, chapterId: string, position: number, textHash: string) {
	return path.posix.join(
		'narration',
		safeStorageName(projectId),
		safeStorageName(chapterId),
		'segments',
		`${String(position + 1).padStart(4, '0')}-${textHash.slice(0, 10)}.audio`,
	)
}

function finalRelative(projectId: string, chapterId: string, format: string) {
	return path.posix.join('narration', safeStorageName(projectId), safeStorageName(chapterId), `chapter.${format}`)
}

function hashText(value: string) {
	return createHash('sha256').update(value, 'utf8').digest('hex')
}

function getJob(projectId: string, chapterId: string) {
	return db.prepare(`${JOB_SELECT} WHERE project_id = ? AND chapter_id = ?`).get(projectId, chapterId) as JobRow | undefined
}

function listSegments(projectId: string, chapterId: string) {
	return db
		.prepare(
			`SELECT position, text, text_hash AS textHash, status, file_path AS filePath, bytes, error, updated_at AS updatedAt
			FROM chapter_audio_segments WHERE project_id = ? AND chapter_id = ? ORDER BY position`,
		)
		.all(projectId, chapterId) as SegmentRow[]
}

function emptySnapshot(chapterId: string): ChapterAudioSnapshot {
	return {
		chapterId,
		chapterTitle: '',
		chapterNumber: 0,
		status: 'none',
		totalSegments: 0,
		doneSegments: 0,
		sourceHash: '',
		model: '',
		voice: '',
		format: null,
		bytes: null,
		hasAudio: false,
		error: null,
		updatedAt: 0,
	}
}

function snapshotFromJob(job: JobRow): ChapterAudioSnapshot {
	const hasAudio = job.status === 'done' && Boolean(job.filePath) && existsSync(absolutePath(job.filePath!))
	if (job.status === 'done' && !hasAudio) {
		return {
			chapterId: job.chapterId,
			chapterTitle: job.chapterTitle,
			chapterNumber: job.chapterNumber,
			status: 'failed',
			totalSegments: job.totalSegments,
			doneSegments: job.doneSegments,
			sourceHash: job.sourceHash,
			model: job.model,
			voice: job.voice,
			format: null,
			bytes: null,
			hasAudio: false,
			error: '本地音频文件不存在，请重新生成整章音频。',
			updatedAt: job.updatedAt,
		}
	}
	return {
		chapterId: job.chapterId,
		chapterTitle: job.chapterTitle,
		chapterNumber: job.chapterNumber,
		status: job.status as ChapterAudioSnapshot['status'],
		totalSegments: job.totalSegments,
		doneSegments: job.doneSegments,
		sourceHash: job.sourceHash,
		model: job.model,
		voice: job.voice,
		format: job.format,
		bytes: hasAudio ? job.bytes : null,
		hasAudio,
		error: job.error,
		updatedAt: job.updatedAt,
	}
}

export function chapterAudioStatus(projectId: string, chapterId: string): ChapterAudioSnapshot {
	let job = getJob(projectId, chapterId)
	if (!job) return emptySnapshot(chapterId)
	if (job.status === 'running' && Date.now() - job.updatedAt > STALE_RUNNING_MS) {
		const message = '生成任务中断（服务可能已重启）；已完成的分段已保留，可再次生成继续。'
		const updated = db
			.prepare(
				`UPDATE chapter_audio SET status='failed', error=?, updated_at=?
				WHERE project_id=? AND chapter_id=? AND run_id=? AND status='running'`,
			)
			.run(message, Date.now(), projectId, chapterId, job.runId)
		if (updated.changes) job = getJob(projectId, chapterId) ?? job
	}
	return snapshotFromJob(job)
}

function writeAtomic(target: string, data: Buffer) {
	mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
	const temporary = `${target}.${randomUUID()}.tmp`
	try {
		writeFileSync(temporary, data, { mode: 0o600, flag: 'wx' })
		renameSync(temporary, target)
	} finally {
		try {
			unlinkSync(temporary)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
		}
	}
}

function failJob(projectId: string, chapterId: string, runId: string, message: string) {
	try {
		db.prepare(
			`UPDATE chapter_audio SET status='failed', error=?, updated_at=?
			WHERE project_id=? AND chapter_id=? AND run_id=? AND status IN ('queued', 'running')`,
		).run(message.slice(0, 300), Date.now(), projectId, chapterId, runId)
	} catch (error) {
		console.error('无法记录整章语音失败状态', error)
	}
}

function audioErrorMessage(error: unknown, fallback = '语音合成失败或连接中断，请稍后重试。') {
	if (error instanceof Error) {
		const status = (error as { status?: unknown }).status
		if (typeof status === 'number') return `千问语音合成失败（HTTP ${status}）。`
		if (/timeout|abort/i.test(error.name)) return '语音请求超时或已中断，请稍后重试。'
		if (/^[\u4e00-\u9fa5]/.test(error.message)) return error.message.slice(0, 240)
	}
	return fallback
}

export function enqueueChapterAudio(
	projectId: string,
	input: { chapterId: string; chapterTitle?: string; chapterNumber?: number; text: string; model: string; voice: string },
): { snapshot: ChapterAudioSnapshot; runId: string | null; needsRun: boolean } {
	const chapterId = String(input.chapterId ?? '').trim()
	if (!chapterId || chapterId.length > 128 || /[\0\r\n]/.test(chapterId)) throw new ChapterAudioError('章节编号无效。', 400)
	const chapterTitle = String(input.chapterTitle ?? '').replace(/[\0\r\n]+/g, ' ').trim().slice(0, 160) || '未命名章节'
	const chapterNumber =
		Number.isSafeInteger(input.chapterNumber) && (input.chapterNumber as number) > 0 && (input.chapterNumber as number) <= 100000
			? (input.chapterNumber as number)
			: 0
	const rawText = typeof input.text === 'string' ? input.text : ''
	const normalized = narrationText(rawText).trim()
	if (!normalized) throw new ChapterAudioError('本章正文为空，无法生成整章语音。', 400)
	if (Array.from(normalized).length > MAX_CHAPTER_CHARS) {
		throw new ChapterAudioError(`本章正文超过 ${MAX_CHAPTER_CHARS} 字，暂不支持一次生成整章音频。`, 400)
	}
	const segments = narrationSegments(normalized, NARRATION_CHUNK_LIMIT)
	if (!segments.length) throw new ChapterAudioError('本章没有可朗读的正文。', 400)
	if (segments.length > MAX_SEGMENTS) throw new ChapterAudioError('本章分段过多，请缩短正文后重试。', 400)
	const hash = hashText(normalized)
	const existing = getJob(projectId, chapterId)

	const staleRunning = existing?.status === 'running' && Date.now() - existing.updatedAt > STALE_RUNNING_MS
	if (existing && !staleRunning && existing.sourceHash === hash && existing.model === input.model && existing.voice === input.voice) {
		if (existing.status === 'done' && existing.filePath && existsSync(absolutePath(existing.filePath))) {
			return { snapshot: chapterAudioStatus(projectId, chapterId), runId: null, needsRun: false }
		}
		if (existing.status === 'queued' || existing.status === 'running') {
			if (chapterTitle !== existing.chapterTitle || chapterNumber !== existing.chapterNumber) {
				db.prepare(
					'UPDATE chapter_audio SET chapter_title=?, chapter_number=?, updated_at=? WHERE project_id=? AND chapter_id=? AND run_id=?',
				).run(chapterTitle, chapterNumber, Date.now(), projectId, chapterId, existing.runId)
			}
			return { snapshot: chapterAudioStatus(projectId, chapterId), runId: existing.runId, needsRun: true }
		}
	}

	const directory = chapterDir(projectId, chapterId)
	const segmentsDir = path.join(directory, 'segments')
	mkdirSync(segmentsDir, { recursive: true, mode: 0o700 })
	const canReuse = Boolean(existing && existing.model === input.model && existing.voice === input.voice)
	const oldSegments = existing ? listSegments(projectId, chapterId) : []
	const reusable = new Map<string, SegmentRow[]>()
	if (canReuse) {
		for (const row of oldSegments) {
			if (row.status !== 'done' || !row.filePath) continue
			if (!existsSync(absolutePath(row.filePath))) continue
			const queue = reusable.get(row.textHash) ?? []
			queue.push(row)
			reusable.set(row.textHash, queue)
		}
	}
	const prepared = segments.map((text, position) => {
		const textHash = hashText(text)
		const targetRel = segmentRelative(projectId, chapterId, position, textHash)
		const source = reusable.get(textHash)?.shift()
		if (source?.filePath) {
			const sourceAbs = absolutePath(source.filePath)
			const targetAbs = absolutePath(targetRel)
			if (path.resolve(sourceAbs) !== path.resolve(targetAbs)) copyFileSync(sourceAbs, targetAbs)
			return { position, text, textHash, status: 'done', filePath: targetRel, bytes: statSync(targetAbs).size }
		}
		return { position, text, textHash, status: 'pending', filePath: null as string | null, bytes: null as number | null }
	})
	const doneSegments = prepared.filter((item) => item.status === 'done').length
	const now = Date.now()
	const runId = randomUUID()
	if (existing?.filePath) {
		try {
			unlinkSync(absolutePath(existing.filePath))
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('无法删除旧的整章音频', error)
		}
	}
	db.transaction(() => {
		db.prepare(
			`INSERT INTO chapter_audio(project_id, chapter_id, chapter_title, chapter_number, source_hash, run_id, status,
				total_segments, done_segments, model, voice, file_path, format, bytes, error, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
			ON CONFLICT(project_id, chapter_id) DO UPDATE SET
				chapter_title=excluded.chapter_title, chapter_number=excluded.chapter_number, source_hash=excluded.source_hash,
				run_id=excluded.run_id, status='queued', total_segments=excluded.total_segments,
				done_segments=excluded.done_segments, model=excluded.model, voice=excluded.voice,
				file_path=NULL, format=NULL, bytes=NULL, error=NULL, updated_at=excluded.updated_at`,
		).run(
			projectId,
			chapterId,
			chapterTitle,
			chapterNumber,
			hash,
			runId,
			prepared.length,
			doneSegments,
			input.model,
			input.voice,
			now,
			now,
		)
		db.prepare('DELETE FROM chapter_audio_segments WHERE project_id=? AND chapter_id=?').run(projectId, chapterId)
		const insert = db.prepare(
			`INSERT INTO chapter_audio_segments(project_id, chapter_id, position, text, text_hash, status, file_path, bytes, error, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
		)
		for (const item of prepared) {
			insert.run(projectId, chapterId, item.position, item.text, item.textHash, item.status, item.filePath, item.bytes, now)
		}
	})()
	return { snapshot: chapterAudioStatus(projectId, chapterId), runId, needsRun: true }
}

export function stopChapterAudio(projectId: string, chapterId: string): ChapterAudioSnapshot {
	const trimmed = String(chapterId ?? '').trim()
	if (!trimmed || trimmed.length > 128) throw new ChapterAudioError('章节编号无效。', 400)
	const job = getJob(projectId, trimmed)
	if (!job) return emptySnapshot(trimmed)
	if (job.status === 'queued' || job.status === 'running') {
		db.prepare(
			`UPDATE chapter_audio SET status='stopped', error='已停止生成；已完成的分段已保留，可继续生成。', updated_at=?
			WHERE project_id=? AND chapter_id=? AND run_id=?`,
		).run(Date.now(), projectId, trimmed, job.runId)
	}
	return chapterAudioStatus(projectId, trimmed)
}

type AudioGlobal = typeof globalThis & { __chapterAudioChain?: Promise<void> }
const audioGlobal = globalThis as AudioGlobal

function scheduleAudioTask(task: () => Promise<void>) {
	const previous = audioGlobal.__chapterAudioChain ?? Promise.resolve()
	const next = previous
		.catch(() => {})
		.then(task)
		.catch((error) => console.error('整章语音队列异常', error))
	audioGlobal.__chapterAudioChain = next
	return next
}

export function scheduleChapterAudio(projectId: string, chapterId: string, runId: string) {
	return scheduleAudioTask(() => processChapterAudio(projectId, chapterId, runId))
}

function currentJob(projectId: string, chapterId: string, runId: string) {
	const job = getJob(projectId, chapterId)
	return job && job.runId === runId ? job : null
}

function markProgress(projectId: string, chapterId: string, runId: string) {
	const counted = db
		.prepare("SELECT COUNT(*) AS count FROM chapter_audio_segments WHERE project_id=? AND chapter_id=? AND status='done'")
		.get(projectId, chapterId) as { count: number }
	db.prepare('UPDATE chapter_audio SET done_segments=?, updated_at=? WHERE project_id=? AND chapter_id=? AND run_id=?').run(
		counted.count,
		Date.now(),
		projectId,
		chapterId,
		runId,
	)
	return counted.count
}

async function downloadAudio(url: string) {
	let lastError: unknown
	for (let attempt = 0; attempt < 2; attempt += 1) {
		try {
			const response = await fetch(url, {
				redirect: 'error',
				signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
			})
			if (!response.ok) throw new Error(`下载语音文件失败（HTTP ${response.status}）。`)
			const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
			if (
				contentType &&
				!contentType.startsWith('audio/') &&
				contentType !== 'application/octet-stream' &&
				contentType !== 'binary/octet-stream'
			) {
				throw new Error('语音地址返回的不是音频文件。')
			}
			const bytes = Buffer.from(await response.arrayBuffer())
			if (!bytes.length) throw new Error('语音文件为空。')
			if (bytes.length > MAX_SEGMENT_BYTES) throw new Error('单段语音文件过大，无法保存。')
			return bytes
		} catch (error) {
			lastError = error
			if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 400))
		}
	}
	throw lastError instanceof Error ? lastError : new Error('下载语音文件失败。')
}

export async function processChapterAudio(projectId: string, chapterId: string, runId: string): Promise<void> {
	let job = currentJob(projectId, chapterId, runId)
	if (!job || (job.status !== 'queued' && job.status !== 'running')) return

	const speech = getSpeechConfiguration()
	if (!speech) {
		failJob(projectId, chapterId, runId, '请先配置百炼密钥或 DASHSCOPE_TTS_API_KEY，再生成整章语音。')
		return
	}
	if ((job.model && job.model !== speech.model) || (job.voice && job.voice !== speech.voice)) {
		failJob(projectId, chapterId, runId, '百炼语音配置已变更，请重新生成整章音频。')
		return
	}
	const claimed = db
		.prepare(
			`UPDATE chapter_audio SET status='running', error=NULL, updated_at=?
			WHERE project_id=? AND chapter_id=? AND run_id=? AND status IN ('queued', 'running')`,
		)
		.run(Date.now(), projectId, chapterId, runId)
	if (!claimed.changes) return
	job = currentJob(projectId, chapterId, runId)
	if (!job) return

	const segmentsDir = path.join(chapterDir(projectId, chapterId), 'segments')
	mkdirSync(segmentsDir, { recursive: true, mode: 0o700 })
	const rows = listSegments(projectId, chapterId)
	for (const row of rows) {
		if (row.status === 'done' && (!row.filePath || !existsSync(absolutePath(row.filePath)))) {
			db.prepare(
				"UPDATE chapter_audio_segments SET status='pending', file_path=NULL, bytes=NULL, error=NULL, updated_at=? WHERE project_id=? AND chapter_id=? AND position=?",
			).run(Date.now(), projectId, chapterId, row.position)
			row.status = 'pending'
			row.filePath = null
			row.bytes = null
		}
	}
	const keepFiles = new Set(rows.filter((row) => row.status === 'done' && row.filePath).map((row) => path.basename(row.filePath!)))
	try {
		for (const name of readdirSync(segmentsDir)) {
			if (keepFiles.has(name)) continue
			try {
				unlinkSync(path.join(segmentsDir, name))
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
			}
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('无法清理旧分段音频', error)
	}
	markProgress(projectId, chapterId, runId)

	for (const segmentRow of rows) {
		const before = currentJob(projectId, chapterId, runId)
		if (!before || before.status !== 'running') return
		if (segmentRow.status === 'done' && segmentRow.filePath && existsSync(absolutePath(segmentRow.filePath))) continue

		db.prepare('UPDATE chapter_audio SET updated_at=? WHERE project_id=? AND chapter_id=? AND run_id=?').run(
			Date.now(),
			projectId,
			chapterId,
			runId,
		)
		const index = segmentRow.position + 1
		const params = speechParameters(speech.billingMode, segmentRow.text)
		let downloaded: Buffer
		try {
			const result = await logAiCall(
				db,
				{
					purpose: '整章语音合成',
					projectId,
					detail: `${job.chapterTitle} 第${index}/${rows.length}段`,
					apiKey: speech.apiKey,
				},
				params,
				async (input) => {
					const response = await fetch(speech.url, {
						method: 'POST',
						headers: { Authorization: 'Bearer ' + speech.apiKey, 'Content-Type': 'application/json' },
						signal: AbortSignal.timeout(SEGMENT_TIMEOUT_MS),
						redirect: 'error',
						body: JSON.stringify(input),
					})
					if (!response.ok) throw Object.assign(new Error('千问朗读失败'), { status: response.status })
					const data = (await response.json()) as {
						output?: { audio?: { url?: unknown } }
						request_id?: string
						usage?: unknown
					}
					const url = playableAudioUrl(data.output?.audio?.url)
					return { url, complete: Boolean(url), requestId: data.request_id, usage: data.usage }
				},
			)
			if (!currentJob(projectId, chapterId, runId)) return
			if (!result.complete || !result.url) throw new Error('未收到可播放的音频。')
			downloaded = await downloadAudio(result.url)
		} catch (error) {
			if (!currentJob(projectId, chapterId, runId)) return
			const message = audioErrorMessage(error)
			db.prepare(
				'UPDATE chapter_audio_segments SET error=?, updated_at=? WHERE project_id=? AND chapter_id=? AND position=?',
			).run(message, Date.now(), projectId, chapterId, segmentRow.position)
			failJob(projectId, chapterId, runId, message)
			return
		}
		if (!currentJob(projectId, chapterId, runId)) return
		try {
			if (!audioFormat(downloaded)) throw new Error('返回的音频不是有效的 MP3/WAV。')
			const targetRel = segmentRelative(projectId, chapterId, segmentRow.position, segmentRow.textHash)
			writeAtomic(absolutePath(targetRel), downloaded)
			db.transaction(() => {
				db.prepare(
					`UPDATE chapter_audio_segments SET status='done', file_path=?, bytes=?, error=NULL, updated_at=?
					WHERE project_id=? AND chapter_id=? AND position=? AND text_hash=?`,
				).run(targetRel, downloaded.length, Date.now(), projectId, chapterId, segmentRow.position, segmentRow.textHash)
				segmentRow.status = 'done'
				segmentRow.filePath = targetRel
				segmentRow.bytes = downloaded.length
				markProgress(projectId, chapterId, runId)
			})()
		} catch (error) {
			if (!currentJob(projectId, chapterId, runId)) return
			const message = audioErrorMessage(error, '保存分段语音失败，请检查本地磁盘后重试。')
			db.prepare(
				'UPDATE chapter_audio_segments SET error=?, updated_at=? WHERE project_id=? AND chapter_id=? AND position=?',
			).run(message, Date.now(), projectId, chapterId, segmentRow.position)
			failJob(projectId, chapterId, runId, message)
			return
		}
	}

	const afterLoop = currentJob(projectId, chapterId, runId)
	if (!afterLoop || afterLoop.status !== 'running') return
	const doneRows = listSegments(projectId, chapterId)
	if (
		doneRows.length !== rows.length ||
		doneRows.some((row) => row.status !== 'done' || !row.filePath || !existsSync(absolutePath(row.filePath)))
	) {
		failJob(projectId, chapterId, runId, '部分分段尚未完成，请再次生成继续。')
		return
	}
	try {
		const buffers = doneRows.map((row) => readFileSync(absolutePath(row.filePath!)))
		const merged = mergeAudioBuffers(buffers)
		const targetRel = finalRelative(projectId, chapterId, merged.format)
		writeAtomic(absolutePath(targetRel), merged.buffer)
		const finished = db
			.prepare(
				`UPDATE chapter_audio SET status='done', done_segments=?, file_path=?, format=?, bytes=?, error=NULL, updated_at=?
				WHERE project_id=? AND chapter_id=? AND run_id=? AND status='running'`,
			)
			.run(rows.length, targetRel, merged.format, merged.buffer.length, Date.now(), projectId, chapterId, runId)
		if (!finished.changes) {
			try {
				unlinkSync(absolutePath(targetRel))
			} catch {
				// 任务已被替换或停止，不保留这次合并结果。
			}
		}
	} catch (error) {
		failJob(projectId, chapterId, runId, audioErrorMessage(error, '合并整章音频失败，请重试。'))
	}
}

export function chapterAudioFile(projectId: string, chapterId: string) {
	const trimmed = String(chapterId ?? '').trim()
	if (!trimmed || trimmed.length > 128) return null
	const job = getJob(projectId, trimmed)
	if (!job || job.status !== 'done' || !job.filePath) return null
	const resolved = absolutePath(job.filePath)
	if (!existsSync(resolved)) return null
	const format = job.format === 'wav' ? 'wav' : 'mp3'
	const title =
		job.chapterTitle
			.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 80) || 'chapter'
	const prefix = job.chapterNumber > 0 ? `第${job.chapterNumber}章 ` : ''
	const filename = `${prefix}${title}.${format}`
	return {
		path: resolved,
		size: statSync(resolved).size,
		mime: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
		filename,
		updatedAt: job.updatedAt,
	}
}
