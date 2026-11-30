import { NextResponse, type NextRequest } from 'next/server'
import { isSameOriginLoopback } from '@/lib/security'
import { getProject, setProjectStatus, type ProjectStatus } from '@/lib/projects'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
type Context = { params: Promise<{ id: string }> }

const statuses: ProjectStatus[] = ['serializing', 'completed']

export async function GET(request: NextRequest, context: Context) {
	const { id } = await context.params
	const project = getProject(id)
	if (!project) return NextResponse.json({ error: '作品不存在。' }, { status: 404 })
	return NextResponse.json({ status: project.status }, { headers: { 'cache-control': 'no-store' } })
}

/** 作品完结状态手动切换（REQ-067）：只改本机 projects 行，不触发任何模型请求。 */
export async function PUT(request: NextRequest, context: Context) {
	if (!isSameOriginLoopback(request)) return NextResponse.json({ error: '请求来源无效。' }, { status: 403 })
	const { id } = await context.params
	if (!getProject(id)) return NextResponse.json({ error: '作品不存在。' }, { status: 404 })
	let body: { status?: unknown }
	try {
		body = await request.json()
	} catch {
		return NextResponse.json({ error: '请求内容无效。' }, { status: 400 })
	}
	if (typeof body?.status !== 'string' || !statuses.includes(body.status as ProjectStatus)) {
		return NextResponse.json({ error: '作品状态只能是连载中或已完结。' }, { status: 400 })
	}
	return NextResponse.json({ project: setProjectStatus(id, body.status as ProjectStatus) })
}
