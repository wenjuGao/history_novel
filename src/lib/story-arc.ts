import 'server-only'
import { db } from '@/lib/db'

export type ArcNode = { id: string; eventId: string | null; title: string; connection: string; personIds: string[] }
export type StoryArc = { version: number; brief: string; nodes: ArcNode[] }

export function readStoryArc(projectId: string): StoryArc | null {
	const row = db.prepare('SELECT version, brief, nodes_json AS nodes FROM story_arc_revisions WHERE project_id = ? ORDER BY version DESC LIMIT 1').get(projectId) as { version: number; brief: string; nodes: string } | undefined
	return row ? { ...row, nodes: JSON.parse(row.nodes) as ArcNode[] } : null
}

export function arcPersonDefaults(projectId: string, arc: StoryArc | null = readStoryArc(projectId)) {
	const defaults = new Map<string, { personality: string; temperament: string; source: string }>()
	if (!arc) return defaults
	const reveals = new Map((db.prepare("SELECT id, reveal FROM plot_events WHERE project_id = ? AND status = 'adopted'").all(projectId) as Array<{ id: string; reveal: string }>).map((event) => [event.id, event.reveal]))
	for (const personId of new Set(arc.nodes.flatMap((node) => node.personIds))) {
		const relevant = arc.nodes.filter((node) => node.personIds.includes(personId))
		const choice = relevant.find((node) => node.connection) ?? relevant[0]
		const cited = relevant.find((node) => node.eventId && reveals.get(node.eventId))
		const conflict = choice.connection
		const tendency = /保护|护送|退路|证人/.test(conflict) ? '重承诺，遇到压力先照应同伴'
			: /核对|追查|查证|调查|核实/.test(conflict) ? '谨慎求证，面对疑点先核实再判断'
				: /对质|追责|公开|抗争/.test(conflict) ? '在冲突中倾向正面交涉'
					: '行事克制，遇到冲突先权衡处境'
		defaults.set(personId, {
			personality: cited?.eventId ? `事件线索 · 「${cited.title}」：${reveals.get(cited.eventId)}`.slice(0, 600)
				: `小说演绎 · 「${choice.title}」的人物初稿：${tendency}。`,
			temperament: conflict ? `小说演绎 · 「${choice.title}」中的处事倾向：${conflict}`.slice(0, 600)
				: `小说演绎 · 围绕「${choice.title}」中的目标与处境塑造精神风貌，待作者核对。`,
			source: relevant.map((node) => node.title).join('、'),
		})
	}
	return defaults
}

export function saveStoryArc(projectId: string, expected: number, brief: string, nodes: ArcNode[]) {
	return db.transaction(() => {
		const current = readStoryArc(projectId)
		if ((current?.version ?? 0) !== expected) return null
		if (current?.brief === brief && JSON.stringify(current.nodes) === JSON.stringify(nodes)) return current
		const version = expected + 1
		db.prepare('INSERT INTO story_arc_revisions (project_id, version, brief, nodes_json) VALUES (?, ?, ?, ?)').run(projectId, version, brief, JSON.stringify(nodes))
		const fill = db.prepare("UPDATE characters SET personality = ?, temperament = ?, profile_source = 'arc' WHERE project_id = ? AND id = ? AND profile_source <> 'manual' AND TRIM(personality) = '' AND TRIM(temperament) = ''")
		const arc = { version, brief, nodes }
		for (const [personId, profile] of arcPersonDefaults(projectId, arc)) {
			fill.run(profile.personality, profile.temperament, projectId, personId)
		}
		return arc
	}).immediate()
}
