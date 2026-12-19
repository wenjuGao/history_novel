"use client";

import { Plus, Route } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useStory } from "@/components/story-provider";
import { threadIssues, threadMarker, threadTasks, type StoryThread } from "@/lib/story-threads";

export function StoryThreadsPanel() {
	const story = useStory();
	if (!story.plan) return null;
	const { chapters, threads = [] } = story.plan;
	const saved = story.data?.plan;
	const issues = threadIssues(threads, chapters);
	const confirmed = new Map(story.data?.storyStates.filter((entry) => entry.status === "confirmed").map((entry) => [entry.chapterId, entry.threads]));
	const firstChange = chapters.findIndex((chapter, index) => saved?.chapters[index]?.id !== chapter.id ||
		JSON.stringify(saved?.chapters[index]) !== JSON.stringify(chapter) ||
		JSON.stringify(threadTasks(saved?.threads ?? [], chapter.id)) !== JSON.stringify(threadTasks(threads, chapter.id)));
	const affected = firstChange < 0 ? [] : chapters.slice(firstChange).filter((chapter) => story.data?.chapters.some((draft) => draft.chapterId === chapter.id && draft.status === "accepted"));
	const busy = story.busy || story.queueRunning || story.hasRunningChapter;
	const options = chapters.map((chapter, index) => <option value={chapter.id} key={chapter.id}>第 {index + 1} 章 · {chapter.title}</option>);
	const selectClass = "min-w-0 rounded-lg border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
	const fieldClass = "flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground";
	function chapterLabel(id: string) {
		const index = chapters.findIndex((chapter) => chapter.id === id);
		return index < 0 ? "" : `第 ${String(index + 1).padStart(2, "0")} 章 ${chapters[index].title}`;
	}

	function edit(id: string, patch: Partial<StoryThread>) {
		story.updatePlan((plan) => ({ ...plan, threads: (plan.threads ?? []).map((thread) => thread.id === id ? { ...thread, ...patch } : thread) }));
	}

	return (
		<section className="flex flex-col gap-2 rounded-lg border border-border bg-card px-4 py-3 shadow-xs" aria-label="跨章伏笔">
			<div className="flex flex-wrap items-center gap-2">
				<h3 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
					<Route size={14} className="text-muted-foreground" aria-hidden="true" />
					跨章伏笔
				</h3>
				<span className="text-[11.5px] text-muted-foreground">{threads.length} 条 · 随章节规划一并保存</span>
				<Button
					className="ml-auto"
					size="sm"
					variant="outline"
					disabled={busy || !chapters.length || threads.length >= 40}
					onClick={() => story.updatePlan((plan) => ({
						...plan, threads: [...(plan.threads ?? []), { id: crypto.randomUUID(), title: "新伏笔", reveal: "", plant: chapters[0].id, developments: [], payoff: "" }],
					}))}
				>
					<Plus size={13} aria-hidden="true" />添加伏笔
				</Button>
			</div>
			{threads.map((thread, index) => {
				const planted = confirmed.get(thread.plant)?.includes(threadMarker(thread.id, "plant"));
				const paid = confirmed.get(thread.payoff)?.includes(threadMarker(thread.id, "payoff"));
				const progressed = thread.developments.filter((id) => confirmed.get(id)?.includes(threadMarker(thread.id, "development"))).length;
				const planText = thread.developments.length
					? `计划推进：${thread.developments.map(chapterLabel).join("、")}`
					: thread.plant ? `计划埋设：${chapterLabel(thread.plant)}` : "尚未设置计划";
				return <details className="group rounded-lg border border-border bg-surface" key={thread.id} open={index === threads.length - 1 || undefined}>
					<summary className="flex min-h-[34px] cursor-pointer list-none items-center gap-2 px-2.5 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
						<span className="text-[10px] text-muted-foreground/70 transition-transform group-open:rotate-90" aria-hidden="true">▸</span>
						<strong className="shrink-0 text-[12.5px] font-semibold text-foreground">{thread.title || "未命名伏笔"}</strong>
						<span className="min-w-0 flex-1 truncate pl-1 text-[11.5px]">{planText}</span>
						<span className="shrink-0 font-mono text-[10px] text-muted-foreground/80">
							{paid ? "已回收" : planted ? "已埋设" : "待埋设"}{thread.developments.length > 0 && ` · 推进 ${progressed}/${thread.developments.length}`}
						</span>
					</summary>
					<div className="flex flex-col gap-2 border-t border-border px-2.5 py-2.5 text-xs">
						<label className={fieldClass}>伏笔名称
							<Input className="h-8 text-xs" value={thread.title} maxLength={120} onChange={(event) => edit(thread.id, { title: event.target.value })} />
						</label>
						<div className="grid gap-2 sm:grid-cols-2">
							<label className={fieldClass}>计划埋设
								<select className={selectClass} value={thread.plant} onChange={(event) => edit(thread.id, { plant: event.target.value })}>
									<option value="">请选择</option>{options}
								</select>
							</label>
							<label className={fieldClass}>计划回收
								<select className={selectClass} value={thread.payoff} onChange={(event) => edit(thread.id, { payoff: event.target.value })}>
									<option value="">待定</option>{options}
								</select>
							</label>
						</div>
						<label className={fieldClass}>计划推进（可多选）
							<select multiple className={`${selectClass} min-h-[72px]`} value={thread.developments} onChange={(event) => edit(thread.id, { developments: Array.from(event.target.selectedOptions, (item) => item.value) })}>
								{options}
							</select>
						</label>
						<label className={fieldClass}>回收时揭示的内容
							<Textarea className="min-h-[52px] resize-y bg-surface text-xs leading-[1.65]" rows={2} maxLength={1000} value={thread.reveal} onChange={(event) => edit(thread.id, { reveal: event.target.value })} />
						</label>
						<Button className="self-start text-muted-foreground" variant="ghost" size="xs" disabled={busy} onClick={() => story.updatePlan((plan) => ({ ...plan, threads: (plan.threads ?? []).filter((item) => item.id !== thread.id) }))}>移除伏笔</Button>
					</div>
				</details>;
			})}
			{issues.length > 0 && <p role="alert" className="text-[11.5px] text-destructive">{issues.join(" ")}</p>}
			{story.dirty && affected.length > 0 && <p role="status" className="text-[11px] leading-relaxed text-muted-foreground">保存调整后将保留正文，下列已接受章节需复核：{affected.map((chapter) => chapter.title).join("、")}。</p>}
		</section>
	);
}
