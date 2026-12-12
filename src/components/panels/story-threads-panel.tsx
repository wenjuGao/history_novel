"use client";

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
	const selectClass = "min-w-0 rounded-md border border-input bg-background p-2";

	function edit(id: string, patch: Partial<StoryThread>) {
		story.updatePlan((plan) => ({ ...plan, threads: (plan.threads ?? []).map((thread) => thread.id === id ? { ...thread, ...patch } : thread) }));
	}

	return (
		<section className="grid gap-3 rounded-md border border-border bg-card p-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="font-serif text-lg">跨章伏笔</h2>
				<Button size="sm" variant="outline" disabled={busy || !chapters.length || threads.length >= 40} onClick={() => story.updatePlan((plan) => ({
					...plan, threads: [...(plan.threads ?? []), { id: crypto.randomUUID(), title: "新伏笔", reveal: "", plant: chapters[0].id, developments: [], payoff: "" }],
				}))}>添加伏笔</Button>
			</div>
			{threads.map((thread, index) => {
				const planted = confirmed.get(thread.plant)?.includes(threadMarker(thread.id, "plant"));
				const paid = confirmed.get(thread.payoff)?.includes(threadMarker(thread.id, "payoff"));
				const progressed = thread.developments.filter((id) => confirmed.get(id)?.includes(threadMarker(thread.id, "development"))).length;
				return <details className="rounded-md border border-border p-3" key={thread.id} open={index === threads.length - 1 || undefined}>
					<summary className="cursor-pointer text-sm">{thread.title || "未命名伏笔"} · {paid ? "已回收" : planted ? "已埋设" : "待埋设"}{thread.developments.length > 0 && ` · 推进 ${progressed}/${thread.developments.length}`}</summary>
					<div className="mt-3 grid gap-2 text-sm">
						<label className="grid gap-1">伏笔名称<Input value={thread.title} maxLength={120} onChange={(event) => edit(thread.id, { title: event.target.value })} /></label>
						<div className="grid gap-2 sm:grid-cols-2">
							<label className="grid min-w-0 gap-1">计划埋设<select className={selectClass} value={thread.plant} onChange={(event) => edit(thread.id, { plant: event.target.value })}><option value="">请选择</option>{options}</select></label>
							<label className="grid min-w-0 gap-1">计划回收<select className={selectClass} value={thread.payoff} onChange={(event) => edit(thread.id, { payoff: event.target.value })}><option value="">待定</option>{options}</select></label>
						</div>
						<label className="grid gap-1">计划推进（可多选）
							<select multiple className={selectClass} value={thread.developments} onChange={(event) => edit(thread.id, { developments: Array.from(event.target.selectedOptions, (item) => item.value) })}>{options}</select>
						</label>
						<label className="grid gap-1">回收时揭示的内容<Textarea rows={2} maxLength={1000} value={thread.reveal} onChange={(event) => edit(thread.id, { reveal: event.target.value })} /></label>
						<Button className="self-start justify-self-start" variant="ghost" size="sm" disabled={busy} onClick={() => story.updatePlan((plan) => ({ ...plan, threads: (plan.threads ?? []).filter((item) => item.id !== thread.id) }))}>移除伏笔</Button>
					</div>
				</details>;
			})}
			{issues.length > 0 && <p role="alert" className="text-sm text-destructive">{issues.join(" ")}</p>}
			{story.dirty && affected.length > 0 && <p role="status" className="text-sm text-muted-foreground">保存调整后将保留正文，下列已接受章节需复核：{affected.map((chapter) => chapter.title).join("、")}。</p>}
		</section>
	);
}
