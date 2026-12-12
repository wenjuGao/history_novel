"use client"

import { useEffect, useState, useRef } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useStory, type Chapter, type StoryPlan } from "@/components/story-provider"
import { volumeRanges, type VolumePlan } from "@/lib/volume-plan"
import { threadTasks } from "@/lib/story-threads"

type Settings = { blocked: string | null; proposalIssue: string | null; volumes: VolumePlan; configured: boolean; model: string }
type Preview = { plan: StoryPlan; start: number; count: number; delta: number; version: number; revision: number }
const newId = () => "chapter-" + crypto.randomUUID()

async function send<T>(url: string, body?: unknown, method = "POST"): Promise<T> {
	const response = await fetch(
		url,
		body ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" },
	)
	const data = await response.json()
	if (!response.ok) throw new Error(data.error || "请求失败")
	return data
}

export function ChapterPlanner({ projectId }: { projectId: string }) {
	const story = useStory()
	const plan = story.plan
	const root = "/api/projects/" + projectId
	const url = root + "/outline"
	const [settings, setSettings] = useState<Settings>()
	const [preview, setPreview] = useState<Preview>()
	const [busy, setBusy] = useState("")
	const [error, setError] = useState("")
	const [ai, setAi] = useState(false)
	const [limit, setLimit] = useState<number>()
	const [selected, setSelected] = useState(-1)
	const [note, setNote] = useState("")
	const [parts, setParts] = useState(3)
	const [action, setAction] = useState("修改剧情")
	const stop = useRef(false)
	const previewRef = useRef<HTMLDivElement>(null)
	const version = story.data?.version ?? 0
	useEffect(() => {
		let live = true
		send<Settings>(url)
			.then((data) => {
				if (live) setSettings(data)
			})
			.catch((e) => {
				if (live) setError(e.message)
			})
		return () => {
			live = false
			stop.current = true
		}
	}, [url, version])
	useEffect(() => {
		if (preview) previewRef.current?.scrollIntoView({ block: "start" })
	}, [preview])
	if (!settings) return <p>{error || "正在读取规划…"}</p>
	const revision = settings.volumes.revision
	const ranges = volumeRanges(settings.volumes.volumes)
	if (ranges.length && plan && plan.chapters.length > ranges[ranges.length - 1].to) {
		ranges.push({
			volume: ranges.length + 1,
			from: ranges[ranges.length - 1].to + 1,
			to: plan.chapters.length,
			goal: "尚未归卷，请调整分卷章数",
		})
	}
	const done = plan?.chapters.length ?? 0
	const total = ranges.at(-1)?.to ?? limit ?? plan?.scope.plannedChapters ?? 30
	const next = ranges.find((v) => v.to > done)
	const current = plan?.chapters[selected]
	const blocked = settings.blocked || settings.proposalIssue
	const locked =
		story.hasRunningChapter ||
		!!busy ||
		story.busy ||
		story.dirty ||
		story.queueRunning ||
		story.planQueue.running ||
		!!story.busyChapter ||
		story.status === "loading"
	const completed = story.data?.chapters.filter((d) => d.status === "accepted").length ?? 0
	const base = "/projects/" + projectId
	const nextChapter =
		plan?.chapters.find((c) => !story.data?.chapters.some((d) => d.chapterId === c.id && d.status === "accepted")) ?? plan?.chapters[0]

	async function perform(label: string, fn: () => Promise<void>) {
		setError("")
		setBusy(label)
		stop.current = false
		try {
			await fn()
		} catch (e) {
			setError(e instanceof Error ? e.message : "规划失败")
		} finally {
			setBusy("")
		}
	}

	function extend(end: number) {
		void perform("准备规划", async () => {
			const result = await send<{ plan: StoryPlan }>(url, { action: "stage", expectedVersion: version, plannedChapters: total, end })
			let draft = result.plan
			if (ai) {
				let chapters = [...(plan?.chapters ?? [])]
				let book = plan ? frame(plan) : null
				const ids = new Set(chapters.map((c) => c.id))
				const maxCalls = Math.ceil((end - done) / 10) * 2 + 2
				for (let attempt = 0; chapters.length < end && !stop.current && attempt < maxCalls; attempt++) {
					setBusy("正在规划第 " + (chapters.length + 1) + " 至 " + Math.min(end, chapters.length + 10) + " 章")
					try {
						const group = await send<{ chapters?: Chapter[]; book?: ReturnType<typeof frame>; plan?: StoryPlan; issues?: string[] }>(url, {
							action: "generate-group",
							plannedChapters: total,
							from: chapters.length + 1,
							groupSize: Math.min(10, end - chapters.length),
							accumulated: chapters,
							book,
							allowExternalTransfer: true,
						})
						if (group.issues?.length) throw new Error(group.issues.join("；"))
						book ??= group.book ?? (group.plan ? frame(group.plan) : null)
						const batch = group.chapters ?? group.plan?.chapters.slice(chapters.length)
						if (!batch?.length) throw new Error("本次没有生成章节")
						for (const c of batch) {
							if (ids.has(c.id)) c.id = newId()
							ids.add(c.id)
						}
						chapters = [...chapters, ...batch]
					} catch (cause) {
						if (chapters.length === done) throw cause
						setError((cause instanceof Error ? cause.message : "生成中断") + "。已保留前面生成的内容，请核对预览后保存。")
						break
					}
				}
				if (chapters.length === done) return
				draft = { ...draft, ...book, origin: "model", chapters }
			}
			setPreview({ plan: draft, start: done, count: draft.chapters.length - done, delta: 0, version, revision })
		})
	}

	function adjust() {
		if (!plan || !current) return
		void perform("准备调整", async () => {
			const chapters = [...plan.chapters]
			const following = chapters[selected + 1]
			let replacements: Chapter[]
			let remove = 1
			const prompt = note.trim()
			if (action === "AI 重写本章") {
				if (!ai) throw new Error("请先确认将本章设定和创作要求发送到百炼。")
				const result = await send<{ chapter: Chapter; issues: string[] }>(root + "/chapter-plan", {
					action: "regenerate",
					chapterId: current.id,
					previous: chapters[selected - 1],
					next: following,
					request: prompt,
					allowExternalTransfer: true,
				})
				if (result.issues.length) throw new Error(result.issues.join("；"))
				replacements = [{ ...result.chapter, id: current.id }]
			} else if (action === "合并下一章") {
				if (!following) throw new Error("没有下一章。")
				if (ranges.some((v) => v.to === selected + 1)) throw new Error("请先调整分卷，避免跨卷合并。")
				if (story.data?.chapters.some((c) => c.chapterId === following.id) || threadTasks(plan.threads ?? [], following.id).length)
					throw new Error("下一章已有正文或伏笔关联，不能合并。")
				remove = 2
				replacements = [
					{
						...current,
						plot: [...current.plot, ...following.plot],
						synopsis: [current.synopsis, following.synopsis, prompt].filter(Boolean).join("。"),
						endingHook: following.endingHook,
						historyEvidence: [...new Set([...current.historyEvidence, ...following.historyEvidence])],
						fiction: [...current.fiction, ...following.fiction],
					},
				]
			} else if (action === "扩写为多章") {
				if (!Number.isInteger(parts) || parts < 2 || parts > 10) throw new Error("每次可展开为 2 至 10 章。")
				const beats = ["发现异常", "试探对方", "寻找佐证", "遭遇阻力", "付出代价", "关系变化", "重新判断", "背水一搏", "作出选择", "面对后果"]
				replacements = Array.from({ length: parts }, (_, i) => {
					const beat = beats[Math.round((i * 9) / (parts - 1))]
					const plot = current.plot.filter((_, j) => Math.floor((j * parts) / current.plot.length) === i)
					const focus = (prompt || current.synopsis || current.title).slice(0, 900)
					return {
						...current,
						id: i ? newId() : current.id,
						title: current.title.slice(0, 138) + " · " + beat,
						synopsis: beat + "。" + focus,
						plot: [...plot, beat + "：" + focus],
						endingHook: i === parts - 1 ? current.endingHook : "留下尚未解决的疑问，引向" + beats[Math.round(((i + 1) * 9) / (parts - 1))],
						fiction: [...current.fiction, "扩写部分为小说演绎。"],
					}
				})
			} else {
				if (!prompt) throw new Error("请写下新的剧情内容。")
				if (action === "插入新章") {
					replacements = [
						current,
						{
							...current,
							id: newId(),
							title: prompt.slice(0, 28),
							synopsis: prompt,
							plot: [prompt],
							historyEvidence: [],
							fiction: ["作者新增的虚构桥段"],
							endingHook: following?.title || "留下新的问题",
						},
					]
				} else replacements = [{ ...current, synopsis: prompt, plot: [prompt] }]
			}
			chapters.splice(selected, remove, ...replacements)
			const delta = replacements.length - remove
			if (chapters.length > 1000 || replacements.some((c) => c.plot.length > 20 || c.synopsis.length > 4000))
				throw new Error("调整超过篇幅限制，请减少章数或精简情节。")
			setPreview({
				plan: {
					...plan,
					chapters,
					origin: "manual",
					scope: { ...plan.scope, plannedChapters: Math.max(done, plan.scope.plannedChapters) + delta },
				},
				start: selected,
				count: replacements.length,
				delta,
				version,
				revision,
			})
		})
	}

	function apply(change: Preview) {
		void perform("正在保存", async () => {
			const index = ranges.findIndex((v) => change.start + 1 <= v.to)
			await send(
				url,
				{
					plan: change.plan,
					expectedVersion: change.version,
					volumeRevision: change.revision,
					shift: change.delta && index >= 0 ? { index, delta: change.delta } : undefined,
				},
				"PUT",
			)
			setPreview(undefined)
			setNote("")
			setAi(false)
			await story.reload()
		})
	}
	return (
		<section className="grid gap-5 text-sm">
			<header className="flex flex-wrap items-center justify-between gap-3">
				<h1 className="font-serif text-2xl">章节规划</h1>
				<Link className="underline" href={base + "/setup/proposals"}>
					调整故事与分卷
				</Link>
			</header>
			<div className="grid gap-3 rounded-xl border bg-card p-5">
				<p>
					预计 {Math.max(total, done)} 章　·　已规划 {done} 章　·　已完成 {completed} 章
				</p>
				<progress className="h-1.5 w-full accent-primary" value={done} max={Math.max(total, done, 1)} />
				{blocked && (
					<p className="text-destructive">
						{blocked}{" "}
						<Link className="underline" href={base + (settings.blocked?.includes("规格") ? "/setup/references" : "/setup/proposals")}>
							{settings.blocked?.includes("规格") ? "查看参考资料" : "查看故事方向"}
						</Link>
					</p>
				)}
				{story.dirty && <p>请先保存当前目录修改。</p>}
				{!blocked && !preview && (
					<fieldset disabled={locked} className="grid gap-3">
						{!ranges.length && (
							<label className="flex items-center gap-3">
								计划总章数
								<Input type="number" className="w-28" value={total} min={1} max={1000} onChange={(e) => setLimit(Number(e.target.value))} />
							</label>
						)}
						{settings.configured && (
							<label className="flex gap-2 text-xs text-muted-foreground">
								<input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} />
								使用 AI，允许将创作设想、人物、史料、章纲和修改要求发送至百炼（{settings.model}，按用量计费或消耗套餐额度）
							</label>
						)}
						{done < total && (
							<div className="flex flex-wrap gap-2">
								{next && <Button onClick={() => extend(next.to)}>规划第 {next.volume} 卷剩余章节</Button>}
								<Button variant={next ? "outline" : "default"} onClick={() => extend(Math.min(total, done + 10))}>
									规划{done ? "接下来" : "前"} {Math.min(10, total - done)} 章
								</Button>
								{total - done > 10 && next?.to !== total && (
									<Button variant="outline" onClick={() => extend(total)}>
										{done ? "补齐全书" : "规划全书"}
									</Button>
								)}
							</div>
						)}
						{done < total && (
							<p className="text-xs text-muted-foreground">
								{ai ? "每次最多生成 10 章，长篇会分批请求。" : "默认生成本地结构草稿，免费且不外发。"}预览后再保存。
							</p>
						)}
					</fieldset>
				)}
				{busy && (
					<p role="status">
						{busy}{" "}
						{ai && busy.startsWith("正在规划") && (
							<Button
								variant="outline"
								onClick={() => {
									stop.current = true
								}}
							>
								本组后停止
							</Button>
						)}
					</p>
				)}
				{nextChapter && !preview && (
					<Link className="font-medium text-primary underline" href={base + "/chapters/" + nextChapter.id}>
						进入正文 · {nextChapter.title}
					</Link>
				)}
			</div>
			{error && (
				<p className="text-destructive" role="alert">
					{error}
				</p>
			)}
			{preview && (
				<div ref={previewRef} className="grid gap-3 rounded-xl border border-primary/50 bg-card p-5">
					<h2 className="font-serif text-lg">
						{preview.start === done ? "追加" : "调整"}预览 · 第 {preview.start + 1} 至 {preview.start + preview.count} 章
					</h2>
					{preview.start < done && (
						<p className="text-muted-foreground">
							原稿 ·{" "}
							{plan?.chapters
								.slice(preview.start, preview.start + preview.count - preview.delta)
								.map((c) => c.synopsis)
								.join(" / ")}
						</p>
					)}
					<div className="max-h-96 divide-y overflow-auto">
						{preview.plan.chapters.slice(preview.start, preview.start + preview.count).map((c) => (
							<div key={c.id} className="py-3">
								<strong>{c.title}</strong>
								<p className="mt-2 leading-6">{c.synopsis}</p>
								<p className="text-xs text-muted-foreground">{c.plot.join(" → ")}</p>
							</div>
						))}
					</div>
					<p className="text-xs text-muted-foreground">保存将创建新版本，保留已有正文。改变的章节和后续正文需复核，生成前需重新确认。</p>
					<div className="flex gap-2">
						<Button disabled={locked || !!blocked} onClick={() => apply(preview)}>
							确认保存
						</Button>
						<Button variant="outline" disabled={!!busy} onClick={() => setPreview(undefined)}>
							放弃调整
						</Button>
					</div>
				</div>
			)}
			{!preview &&
				(ranges.length ? ranges : [{ volume: 1, from: 1, to: done, goal: "章节目录" }]).map((v) => (
					<details key={v.volume} open={v.from <= done && v.to >= Math.max(done, 1)} className="rounded-lg border bg-card p-4">
						<summary className="cursor-pointer font-medium">
							{ranges.length ? "第 " + v.volume + " 卷 · " : ""}
							{v.goal}　{v.from > done ? "待规划" : Math.min(v.to, done) - v.from + 1 + " 章"}
						</summary>
						{plan?.chapters.slice(v.from - 1, v.to).map((chapter, i) => (
							<div className="mt-3 border-t pt-3" key={chapter.id}>
								<div className="flex items-center justify-between gap-3">
									<strong>
										{v.from + i}　{chapter.title}
									</strong>
									<Button
										size="xs"
										variant="outline"
										disabled={locked}
										onClick={() => {
											setSelected(selected === v.from + i - 1 ? -1 : v.from + i - 1)
											setNote("")
											setAction("修改剧情")
										}}
									>
										{selected === v.from + i - 1 ? "收起" : "调整"}
									</Button>
								</div>
								<p className="mt-1 line-clamp-3 text-muted-foreground">{chapter.synopsis}</p>
								{selected === v.from + i - 1 && !blocked && (
									<fieldset disabled={locked} className="mt-3 grid gap-2 rounded bg-muted/40 p-3">
										<div className="flex flex-wrap gap-2">
											<select
												className="rounded border bg-background p-2"
												aria-label="调整方式"
												value={action}
												onChange={(e) => setAction(e.target.value)}
											>
												{["修改剧情", "扩写为多章", "合并下一章", "插入新章", ...(settings.configured ? ["AI 重写本章"] : [])].map((a) => (
													<option key={a}>{a}</option>
												))}
											</select>
											{action === "扩写为多章" && (
												<Input
													className="w-24"
													type="number"
													min={2}
													max={10}
													aria-label="扩写章数"
													value={parts}
													onChange={(e) => setParts(Number(e.target.value))}
												/>
											)}
										</div>
										<Textarea
											aria-label="调整要求"
											placeholder={action === "修改剧情" ? "输入新梗概，将替换本章梗概与情节节点" : "例如，增加兄弟之间对遗愿的不同理解"}
											maxLength={1800}
											value={note}
											onChange={(e) => setNote(e.target.value)}
										/>
										<Button className="justify-self-start" size="sm" onClick={adjust}>
											预览调整
										</Button>
									</fieldset>
								)}
							</div>
						))}
					</details>
				))}
		</section>
	)
}

function frame(plan: StoryPlan) {
	const { title, synopsis, centralQuestion, historicalAnchors, fictionBoundary, humanReviewQuestions } = plan
	return { title, synopsis, centralQuestion, historicalAnchors, fictionBoundary, humanReviewQuestions }
}
