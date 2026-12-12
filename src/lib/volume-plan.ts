import { MAX_PLAN_CHAPTERS } from "./plan-limits"

export const freedoms = ["严谨历史", "历史演义", "历史架空"] as const
export const ranks = ["核心", "关联", "背景"] as const
export type Volume = { goal: string; chapters: number; materials?: string[] }
export type VolumePlan = {
	target?: number
	automatic?: boolean
	revision: number
	mode: (typeof freedoms)[number]
	volumes: Volume[]
	levels: Record<string, (typeof ranks)[number]>
}

export function validVolumes(plan: VolumePlan) {
	return (
		plan &&
		Number.isSafeInteger(plan.revision) &&
		freedoms.includes(plan.mode) &&
		Array.isArray(plan.volumes) &&
		plan.volumes.length <= 60 &&
		plan.volumes.every(
			(v) =>
				v &&
				typeof v.goal === "string" &&
				v.goal.trim() &&
				v.goal.length <= 300 &&
				Number.isInteger(v.chapters) &&
				v.chapters > 0 &&
				(v.materials === undefined ||
					(Array.isArray(v.materials) && v.materials.length <= 40 && v.materials.every((id) => typeof id === "string"))),
		) &&
		plan.volumes.reduce((n, v) => n + v.chapters, 0) <= MAX_PLAN_CHAPTERS &&
		plan.levels &&
		typeof plan.levels === "object" &&
		!Array.isArray(plan.levels) &&
		Object.values(plan.levels).every((level) => ranks.includes(level))
	)
}

export function volumeRanges(volumes: Volume[]) {
	let end = 0
	return volumes.map(({ goal, chapters }, index) => {
		const from = end + 1
		end += chapters
		return { volume: index + 1, goal, from, to: end }
	})
}

// 仅在作者指定篇幅且没有既有分卷时准备初稿。
export function suggestVolumes(total: number, conflict: string, direction: string): Volume[] {
	const count = Math.min(8, Math.ceil(total / 25))
	const stages = [
		"让主角面对第一次选择",
		"建立盟友与承诺",
		"让承诺产生代价",
		"揭开被隐瞒的事实",
		"失去原有依靠",
		"重新选择立场",
		"让支线与主线汇合",
		"兑现先前选择的后果",
	]
	return Array.from({ length: count }, (_, i) => ({
		goal: (count === 1 ? direction : stages[Math.round((i * 7) / (count - 1))] + "，围绕“" + conflict.slice(0, 120) + "”推进").slice(0, 300),
		chapters: Math.floor(total / count) + Number(i < total % count),
	}))
}
