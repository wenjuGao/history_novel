import { after, NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { getSpeechConfiguration } from '@/lib/bailian'
import { isLoopbackRequest, isSameOriginLoopback } from '@/lib/security'
import {
	ChapterAudioError,
	chapterAudioStatus,
	enqueueChapterAudio,
	scheduleChapterAudio,
	stopChapterAudio,
} from '@/lib/chapter-audio'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

type Context = { params: Promise<{ id: string }> }

function projectExists(projectId: string) {
	return Boolean(db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId))
}

function failure(error: string, status: number) {
	return NextResponse.json({ error }, { status })
}

export async function GET(request: NextRequest, { params }: Context) {
	if (!isLoopbackRequest(request)) return failure('仅允许本机访问。', 403)
	const { id } = await params
	if (!projectExists(id)) return failure('作品不存在。', 404)
	const chapterId = request.nextUrl.searchParams.get('chapterId')?.trim() ?? ''
	if (!chapterId || chapterId.length > 128) return failure('请提供有效的章节编号。', 400)
	return NextResponse.json(chapterAudioStatus(id, chapterId), { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest, { params }: Context) {
	if (!isSameOriginLoopback(request)) return failure('请求来源无效。', 403)
	const { id } = await params
	if (!projectExists(id)) return failure('作品不存在。', 404)
	const body = await request.json().catch(() => null)
	if (!body || typeof body !== 'object') return failure('请求内容无效。', 400)
	const action = body.action
	const chapterId = typeof body.chapterId === 'string' ? body.chapterId.trim() : ''
	if (!chapterId || chapterId.length > 128) return failure('请提供有效的章节编号。', 400)

	try {
		if (action === 'stop') {
			return NextResponse.json(stopChapterAudio(id, chapterId), { headers: { 'Cache-Control': 'no-store' } })
		}
		if (action !== 'generate') return failure('请选择有效的整章语音操作。', 400)
		if (body.allowExternalTransfer !== true) return failure('请先确认将正文发送给千问。', 403)
		if (typeof body.text !== 'string') return failure('正文必须为文本。', 400)
		let speech
		try {
			speech = getSpeechConfiguration()
		} catch {
			return failure('百炼配置无效，请检查模型或服务地址。', 400)
		}
		if (!speech) return failure('请配置百炼密钥或 DASHSCOPE_TTS_API_KEY，也可切换到系统语音。', 400)
		const result = enqueueChapterAudio(id, {
			chapterId,
			chapterTitle: typeof body.chapterTitle === 'string' ? body.chapterTitle : '',
			chapterNumber: typeof body.chapterNumber === 'number' ? body.chapterNumber : 0,
			text: body.text,
			model: speech.model,
			voice: speech.voice,
		})
		const runId = result.runId
		if (result.needsRun && runId) {
			after(async () => {
				await scheduleChapterAudio(id, chapterId, runId)
			})
		}
		return NextResponse.json(result.snapshot, {
			status: result.needsRun ? 202 : 200,
			headers: { 'Cache-Control': 'no-store' },
		})
	} catch (error) {
		if (error instanceof ChapterAudioError) return failure(error.message, error.status)
		console.error('整章语音操作失败', error)
		return failure('整章语音操作失败，请稍后重试。', 500)
	}
}
