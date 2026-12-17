import 'server-only'

import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { pinCorpus } from '@/lib/source-text'

export type ProjectStatus = 'serializing' | 'completed'

export type Project = {
	id: string
	name: string
	bookTitle: string | null
	coverId: number | null
	createdAt: string
	updatedAt: string
	version: number
	/** 作品是否已完结：完结后剧情提案不再按起止年份分段选事件。 */
	status: ProjectStatus
}

type ProjectRow = {
	id: string
	name: string
	book_title?: string | null
	cover_id?: number | null
	created_at: string
	updated_at: string
	version: number
	status?: string
}

function toProject(row: ProjectRow): Project {
	return {
		id: row.id,
		name: row.book_title ?? row.name,
		bookTitle: row.book_title ?? null,
		coverId: row.cover_id ?? null,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		version: row.version,
		status: row.status === 'completed' ? 'completed' : 'serializing'
	}
}

const projectColumns = `p.id, p.name, p.book_title, p.created_at, p.updated_at, p.version, p.status,
	(SELECT id FROM book_cover_rounds WHERE project_id = p.id AND selected = 1) AS cover_id`

export function listProjects(): Project[] {
	const rows = db.prepare(`SELECT ${projectColumns} FROM projects p ORDER BY p.updated_at DESC`).all() as ProjectRow[]
	return rows.map(toProject)
}

export function getProject(id: string): Project | null {
	const row = db.prepare(`SELECT ${projectColumns} FROM projects p WHERE p.id = ?`).get(id) as ProjectRow | undefined
	return row ? toProject(row) : null
}

export function projectStatus(id: string): ProjectStatus {
	const row = db.prepare('SELECT status FROM projects WHERE id = ?').get(id) as { status?: string } | undefined
	return row?.status === 'completed' ? 'completed' : 'serializing'
}

export function setProjectStatus(id: string, status: ProjectStatus): Project {
	if (status !== 'serializing' && status !== 'completed') throw new Error('作品状态只能是连载中或已完结。')
	const now = new Date().toISOString()
	const changed = db.prepare('UPDATE projects SET status = ?, updated_at = ? WHERE id = ? AND status != ?').run(status, now, id, status).changes
	// 状态未变时不刷新 updated_at，否则首页的排序会被一次空操作打乱。
	if (!changed && !getProject(id)) throw new Error('作品不存在。')
	return getProject(id)!
}

/** 作品入口：回到首个未完成的前置步骤；全部就绪时回到章节目录。 */
export type ProjectEntryStep = 'scope' | 'references' | 'persons' | 'events' | 'proposals' | 'outline' | 'chapters'

export function resolveProjectEntry(projectId: string): ProjectEntryStep {
	const has = (sql: string) => Boolean(db.prepare(sql).get(projectId))
	if (!has('SELECT 1 FROM project_scope WHERE project_id = ? LIMIT 1')) return 'scope'
	// REQ-056：章纲必须绑定选定提案，未选定回到提案步骤。
	if (!has("SELECT 1 FROM plot_proposals WHERE project_id = ? AND status = 'selected' LIMIT 1")) return 'proposals'
	if (!has('SELECT 1 FROM story_plans WHERE project_id = ? LIMIT 1')) return 'outline'
	return 'chapters'
}

export function createProject(name: string): Project {
	const normalizedName = name.trim()
	if (normalizedName.length < 1 || normalizedName.length > 80) {
		throw new Error('项目名称需为 1 至 80 个字符。')
	}

	const now = new Date().toISOString()
	const row: ProjectRow = {
		id: randomUUID(),
		name: normalizedName,
		created_at: now,
		updated_at: now,
		version: 1
	}

	db.prepare('INSERT INTO projects (id, name, created_at, updated_at, version) VALUES (@id, @name, @created_at, @updated_at, @version)').run(row)
	// 新建项目只固定古籍。参考小说由作者在构思时选择。
	// 两者尚未入库时不阻断建项目，由「参考资料」面板提示重试。
	try {
		pinCorpus(row.id)
	} catch {
		// 忽略：corpus_state 为空时留待用户在资料面板执行 npm run corpus:index 后重新固定。
	}
	return toProject(row)
}
