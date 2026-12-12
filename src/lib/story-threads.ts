export type StoryThread = { id: string; title: string; reveal: string; plant: string; developments: string[]; payoff: string }
export type ThreadPhase = "plant" | "development" | "payoff"
export const threadPhaseNames: Record<ThreadPhase, string> = { plant: "埋设", development: "推进", payoff: "回收" }

export function threadTasks(threads: readonly StoryThread[], chapterId: string) {
	return threads.flatMap((thread) => {
		const phase: ThreadPhase | null = thread.plant === chapterId ? "plant" : thread.payoff === chapterId ? "payoff"
			: thread.developments.includes(chapterId) ? "development" : null
		return phase ? [{ id: thread.id, title: thread.title, phase, ...(phase === "payoff" ? { reveal: thread.reveal } : {}) }] : []
	})
}

export function threadMarker(id: string, phase: ThreadPhase) {
	return `[伏笔:${id}:${phase}]`
}

export function isThreadMarker(value: string) {
	return value.startsWith("[伏笔:")
}

export function validThreadShape(value: unknown): value is StoryThread[] {
	return Array.isArray(value) && value.length <= 40 && value.every((thread) =>
		thread && typeof thread.id === "string" && /^[a-z0-9-]{1,64}$/.test(thread.id) &&
		typeof thread.title === "string" && thread.title.trim().length > 0 && thread.title.length <= 120 &&
		typeof thread.reveal === "string" && thread.reveal.length <= 1000 &&
		typeof thread.plant === "string" && typeof thread.payoff === "string" &&
		Array.isArray(thread.developments) && thread.developments.length <= 30 &&
		thread.developments.every((id: unknown) => typeof id === "string"))
}

export function threadIssues(threads: readonly StoryThread[], chapters: readonly { id: string }[]) {
	const index = new Map(chapters.map((chapter, position) => [chapter.id, position]))
	const ids = new Set<string>()
	return threads.flatMap((thread) => {
		const start = index.get(thread.plant)
		const end = thread.payoff ? index.get(thread.payoff) : chapters.length
		const developments = thread.developments.map((id) => index.get(id))
		const conflict = ids.has(thread.id) || start === undefined || end === undefined || end <= start ||
			new Set(developments).size !== developments.length ||
			developments.some((position) => position === undefined || position <= start || position >= end)
		ids.add(thread.id)
		return conflict ? [`「${thread.title || "未命名伏笔"}」的埋设、推进或回收章节无效，需按该顺序安排。`] : []
	})
}
