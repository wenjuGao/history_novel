import { NextResponse, type NextRequest } from 'next/server'
import { isLoopbackRequest, isSameOriginLoopback } from '@/lib/security'
import { publishConfigView, savePublishSettings } from '@/lib/publish-settings'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
	if (!isLoopbackRequest(request)) return NextResponse.json({ error: '仅允许本机访问。' }, { status: 403 })
	return NextResponse.json(publishConfigView(), { headers: { 'cache-control': 'no-store' } })
}

/** 发布自检的接入点与阈值；AccessKey 仅从环境变量读取，不经此接口保存。 */
export async function POST(request: NextRequest) {
	if (!isSameOriginLoopback(request)) return NextResponse.json({ error: '请求来源无效。' }, { status: 403 })
	let body: { endpoint?: unknown; threshold?: unknown }
	try {
		body = await request.json()
	} catch {
		return NextResponse.json({ error: '请求内容无效。' }, { status: 400 })
	}
	const endpoint = typeof body.endpoint === 'string' ? body.endpoint : undefined
	const threshold = typeof body.threshold === 'number' ? body.threshold : undefined
	try {
		savePublishSettings({ endpoint, threshold })
	} catch (cause) {
		return NextResponse.json({ error: cause instanceof Error ? cause.message : '无法保存配置。' }, { status: 400 })
	}
	return NextResponse.json(publishConfigView())
}
