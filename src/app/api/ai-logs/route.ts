import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { isLoopbackRequest } from '@/lib/security'

export const dynamic = 'force-dynamic'

const pageSize = 20
// 最长请求时限为 10 分钟。进程意外退出后，未能更新的记录不能一直显示为调用中。
const columns = `
	l.id, l.purpose, l.detail, l.model, l.project_id AS projectId, coalesce(p.book_title, p.name) AS projectName,
	l.started_at AS startedAt, l.duration_ms AS durationMs, l.request_id AS requestId,
	l.prompt_tokens AS promptTokens, l.completion_tokens AS completionTokens, l.error_summary AS error,
	CASE WHEN l.status='running' AND l.started_at < (unixepoch() - 900) * 1000 THEN 'unknown' ELSE l.status END AS status`
const source = 'FROM ai_call_logs l LEFT JOIN projects p ON p.id=l.project_id'

function json(data: unknown, status = 200) {
	return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function GET(request: NextRequest) {
	if (!isLoopbackRequest(request)) return json({ error: '仅允许本机访问。' }, 403)
	const query = request.nextUrl.searchParams
	try {
		if (query.has('id')) {
			const id = Number(query.get('id'))
			if (!Number.isSafeInteger(id) || id < 1) return json({ error: '日志编号无效。' }, 400)
			const row = db.prepare(`SELECT ${columns}, l.parameters_json AS parameters ${source} WHERE l.id=?`)
				.get(id) as { parameters: string } | undefined
			return row ? json({ ...row, parameters: JSON.parse(row.parameters) }) : json({ error: '这条日志已不存在。' }, 404)
		}

		const page = Number(query.get('page') ?? 1)
		if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) return json({ error: '页码无效。' }, 400)
		const conditions: string[] = []
		const values: string[] = []
		const purpose = query.get('purpose')
		const project = query.get('project')
		if (purpose) {
			conditions.push('l.purpose=?')
			values.push(purpose)
		}
		if (project === 'global') conditions.push('l.project_id IS NULL')
		else if (project) {
			conditions.push('l.project_id=?')
			values.push(project)
		}
		const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
		const { total } = db.prepare(`SELECT count(*) AS total FROM ai_call_logs l ${where}`).get(...values) as { total: number }
		const entries = db.prepare(`SELECT ${columns} ${source} ${where} ORDER BY l.id DESC LIMIT ? OFFSET ?`)
			.all(...values, pageSize, (page - 1) * pageSize)
		const purposes = db.prepare('SELECT DISTINCT purpose FROM ai_call_logs ORDER BY purpose').pluck().all()
		const projects = db.prepare('SELECT id, coalesce(book_title, name) AS name FROM projects WHERE id IN (SELECT DISTINCT project_id FROM ai_call_logs) ORDER BY name').all()
		return json({ entries, total, pages: Math.max(1, Math.ceil(total / pageSize)), purposes, projects })
	} catch {
		return json({ error: '读取 AI 调用日志失败，请稍后重试。' }, 500)
	}
}
