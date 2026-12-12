import type { Chapter, ChapterDraft, StoryStateEntry } from "@/components/story-provider";
import type { ChapterStoryState } from "./chapter-state";

function parseMeta(json: string) {
	try {
		return JSON.parse(json);
	} catch {
		return null;
	}
}

function readState(metaJson: string | null): Partial<ChapterStoryState> {
	const meta = metaJson && parseMeta(metaJson);
	const state = meta?.storyState ?? meta?.["故事状态"];
	if (state?.summary || typeof meta?.notes !== "string") return state ?? {};

	// 部分旧稿把缺少最后一个 ] 或 } 的元信息保存在 notes 中。
	const notes = meta.notes.trim();
	const repaired = notes.endsWith("]}") ? notes + "}" : notes.replace(/"\s*}}$/, '"]}}');
	return (parseMeta(notes) ?? parseMeta(repaired))?.storyState ?? state ?? {};
}

function lines(value: unknown) {
	return (Array.isArray(value) ? value : [value])
		.flatMap((item) => typeof item === "string" ? item.split(/\r?\n/) : [])
		.map((item) => item.trim().slice(0, 1000)).filter(Boolean).slice(0, 40);
}

export function prefillChapterState(
	draft: Pick<ChapterDraft, "chapterId" | "inputHash" | "content" | "metaJson" | "status">,
	chapter: Chapter | undefined,
	states: StoryStateEntry[],
) {
	// 作者已确认的空列表也要保留。重生成的草稿可能沿用输入指纹，不能带回旧版状态。
	const confirmed = states.find((item) => draft.status === "accepted" &&
		item.chapterId === draft.chapterId && item.draftInputHash === draft.inputHash);
	const state = confirmed ?? readState(draft.metaJson);
	const summary = typeof state.summary === "string" ? state.summary.trim() : "";
	const body = draft.content.replace(/^\s*#{1,6}[ \t]+[^\n]*/u, "").trim();
	const sentences = body.split(/\n+|(?<=[。！？])(?=[^”’」』])/u)
		.map((s) => s.trim())
		.filter((s) => s.length <= 180 && /[。！？]$/.test(s) && !/[“”]|如果|一旦/.test(s));
	const statements = sentences.filter((s) => !s.endsWith("？"));
	// 只摘录能对应到字段的原句，优先取靠近章末的线索。
	let suggested = !summary;
	function fill(key: Exclude<keyof ChapterStoryState, "summary">, pattern: RegExp, fallback?: string) {
		const saved = lines(state[key]);
		if (confirmed || saved.length) return saved;
		const source = key === "threads" ? sentences : statements;
		const matches = source.filter((s) => pattern.test(s)).slice(-2);
		const result = matches.length ? matches : lines(fallback);
		if (result.length) suggested = true;
		return result;
	}

	// 本地骨架里的写作指令不宜直接作为已发生的剧情传给下一章。
	const synopsis = chapter?.synopsis.trim() ?? "";
	const hook = chapter?.endingHook.trim() ?? "";
	const events = statements.filter((s) => /决定|得知|提议|派出|离开|遭遇|答应|下令|拒绝|逃出|终于|受伤|杀死|投降|战死|说服|救下|被迫|动身|醒来|醒了/.test(s));
	const excerpt = body.length <= 400 ? body : events.slice(-4).join("…") || statements.slice(-3).join("") || body.slice(-400);
	const plannedSummary = /· 单元\d+ ·/.test(synopsis) ? "" : synopsis;
	const plannedHook = /^(留下尚未解决的问题|交代选择的后果)/.test(hook) ? "" : hook;
	const setting = chapter?.time?.trim();
	const plannedLocation = setting && !/[年月日季春夏秋冬]$/.test(setting) ? setting : undefined;
	const initial: ChapterStoryState = {
		summary: (summary || plannedSummary || excerpt || draft.content.trim()).slice(0, 4000),
		locations: fill("locations", /身在|身处|留在|驻扎|驻守|抵达|赶到|回到|来到|退至|躲在|独自站在|在[^，。！？]{1,6}(?:城|府|州|营|殿|驿|镇|关|县|门|堂)[中内外里]?[，。]/, plannedLocation),
		relations: fill("relations", /结盟|反目|决裂|和解|信任|猜忌|背叛|投靠|归顺|结怨|盟友|疏远|联手|同盟/),
		knowledge: fill("knowledge", /知道|不知|得知|获悉|明白|意识到|发现|察觉|听说|蒙在鼓里|隐瞒|尚未查明/),
		threads: fill("threads", /下落不明|仍未|尚未|悬而未决|究竟|到底|？$/, plannedHook),
	};
	return { initial, suggested, confirmed };
}
