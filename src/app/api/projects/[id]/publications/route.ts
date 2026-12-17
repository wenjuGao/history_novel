import { NextResponse, type NextRequest } from 'next/server'
import { getProject } from '@/lib/projects'
import { isLoopbackRequest, isSameOriginLoopback } from '@/lib/security'
import { detectAigcText } from '@/lib/content-security.mjs'
import { contentSecurityConfigured, getPublishSettings } from '@/lib/publish-settings'
import { acceptedChapterContent, markPublished, publishOverview, recordDetection, withdrawPublication } from '@/lib/publications'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

type Context = { params: Promise<{ id: string }> }
type ChapterTarget = { content: string; title: string; hash: string }

// text_aigc_detector 单次最多 5000 字，长章节按此分块顺序检测。
const chunkSize = 5000

function chunkText(text: string) {
	const chunks: string[] = []
	for (let start = 0; start < text.length; start += chunkSize) chunks.push(text.slice(start, start + chunkSize))
	return chunks.length ? chunks : ['']
}

export async function GET(request: NextRequest, context: Context) {
	if (!isLoopbackRequest(request)) return NextResponse.json({ error: '仅允许本机访问。' }, { status: 403 })
	const { id } = await context.params
	if (!getProject(id)) return NextResponse.json({ error: '作品不存在。' }, { status: 404 })
	return NextResponse.json(
		{ ...publishOverview(id), configured: contentSecurityConfigured() },
		{ headers: { 'cache-control': 'no-store' } },
	)
}

/** 发布辅助动作：detect 运行 AIGC 自检；publish / withdraw 记录或撤回手动确认的发布状态。 */
export async function POST(request: NextRequest, context: Context) {
	if (!isSameOriginLoopback(request)) return NextResponse.json({ error: '请求来源无效。' }, { status: 403 })
	const { id } = await context.params
	if (!getProject(id)) return NextResponse.json({ error: '作品不存在。' }, { status: 404 })

	let body: { action?: unknown; chapterId?: unknown; platform?: unknown; url?: unknown }
	try {
		body = await request.json()
	} catch {
		return NextResponse.json({ error: '请求内容无效。' }, { status: 400 })
	}
	const chapterId = typeof body.chapterId === 'string' ? body.chapterId : ''
	if (!chapterId) return NextResponse.json({ error: '缺少章节参数。' }, { status: 400 })

	if (body.action === 'detect') {
		return detect(id, chapterId)
	}

	const platform = typeof body.platform === 'string' ? body.platform : ''
	if (body.action === 'publish') {
		try {
			const publication = markPublished(id, chapterId, platform, body.url ?? '')
			return NextResponse.json({ ok: true, publication })
		} catch (cause) {
			return NextResponse.json({ error: cause instanceof Error ? cause.message : '无法标记发布。' }, { status: 409 })
		}
	}
	if (body.action === 'withdraw') {
		try {
			withdrawPublication(id, chapterId, platform)
			return NextResponse.json({ ok: true })
		} catch (cause) {
			return NextResponse.json({ error: cause instanceof Error ? cause.message : '无法撤回发布。' }, { status: 409 })
		}
	}
	return NextResponse.json({ error: '不支持的操作。' }, { status: 400 })
}

async function detect(projectId: string, chapterId: string) {
	if (!contentSecurityConfigured()) {
		return NextResponse.json(
			{ error: '尚未配置阿里云内容安全 AccessKey；请先在设置中填写后再运行自检。' },
			{ status: 400 },
		)
	}
	let target: ChapterTarget
	try {
		target = acceptedChapterContent(projectId, chapterId)
	} catch (cause) {
		return NextResponse.json({ error: cause instanceof Error ? cause.message : '无法读取章节正文。' }, { status: 409 })
	}

	const settings = getPublishSettings()
	const responses: unknown[] = []
	let suspected = 0
	let riskLevel = 'unknown'
	let requestId: string | null = null
	try {
		for (const [index, chunk] of chunkText(target.content).entries()) {
			const result = await detectAigcText({
				accessKeyId: settings.accessKeyId,
				accessKeySecret: settings.accessKeySecret,
				endpoint: settings.endpoint,
				content: chunk,
				dataId: `${projectId}-${chapterId}-${target.hash.slice(0, 12)}-${index}`,
			})
			responses.push(result.raw)
			suspected = Math.max(suspected, result.suspected)
			requestId = result.requestId ?? requestId
			if (result.riskLevel === 'high' || (riskLevel !== 'high' && result.riskLevel === 'medium')) riskLevel = result.riskLevel
			else if (riskLevel === 'unknown') riskLevel = result.riskLevel
		}
	} catch (cause) {
		return NextResponse.json({ error: cause instanceof Error ? cause.message : '内容安全检测失败。' }, { status: 502 })
	}

	const passed = suspected < settings.threshold
	recordDetection(projectId, chapterId, target.hash, {
		suspected,
		passed,
		threshold: settings.threshold,
		riskLevel,
		requestId,
		raw: responses,
	})
	return NextResponse.json({
		ok: true,
		passed,
		suspected,
		threshold: settings.threshold,
		riskLevel,
		requestId,
		detectedAt: new Date().toISOString(),
	})
}
