"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronRight, Grid2x2, List, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CreateProjectDialog, type ProjectSummary } from "@/components/create-project-dialog";
import { BookDesignLinks } from "@/components/book-design-links";
import { WorkCover } from "@/components/work-cover";
import { cn } from "@/lib/utils";

type WorkEntry = "scope" | "references" | "persons" | "events" | "proposals" | "outline" | "chapters";

export type WorkSummary = ProjectSummary & { entry: WorkEntry; updatedAtLabel: string };

const entryLabel: Record<WorkEntry, string> = {
	scope: "填写创作设想",
	references: "待固定参考资料",
	persons: "待选择人物",
	events: "待采用事件",
	proposals: "构思故事",
	outline: "规划章节",
	chapters: "章节创作中",
};

function WorkFlags({ work }: { work: WorkSummary }) {
	if (work.status === "completed") return <Badge variant="secondary">已完结</Badge>;
	return (
		<Badge variant={work.entry === "chapters" ? "success" : work.entry === "outline" ? "warning" : "outline"}>
			<span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-current" />
			{entryLabel[work.entry]}
		</Badge>
	);
}

export function WorksHome({ works }: { works: WorkSummary[] }) {
	const router = useRouter();
	const [createOpen, setCreateOpen] = useState(false);
	const [list, setList] = useState<WorkSummary[]>(works);
	const [view, setView] = useState<"grid" | "list">("grid");

	// 服务端已提供首屏列表与进度；此处在客户端校验最新列表，进度标记保持服务端口径。
	useEffect(() => {
		const controller = new AbortController();
		fetch("/api/projects", { cache: "no-store", signal: controller.signal })
			.then(async (response) => {
				const result = (await response.json()) as { projects?: ProjectSummary[]; error?: string };
				if (!response.ok) throw new Error(result.error ?? "无法读取本地作品。");
				return result.projects ?? [];
			})
			.then((projects) => {
				// 挂载后的状态更新发生在 hydration 之后，此处可安全使用本地时区格式化。
				setList((current) =>
					projects.map((project) => {
						const known = current.find((item) => item.id === project.id);
						return {
							...project,
							entry: known?.entry ?? ("scope" as WorkEntry),
							updatedAtLabel:
								known?.updatedAtLabel ?? new Date(project.updatedAt).toLocaleString("zh-CN"),
						};
					}),
				);
			})
			.catch(() => undefined);
		return () => controller.abort();
	}, []);

	function onCreated(project: ProjectSummary) {
		setList((current) => [
			{
				...project,
				entry: "scope",
				updatedAtLabel: new Date(project.updatedAt).toLocaleString("zh-CN"),
			},
			...current,
		]);
		router.push(`/projects/${project.id}`);
	}

	const grid = view === "grid";
	const completed = list.filter((work) => work.status === "completed").length;
	const latest = list[0]?.updatedAtLabel.split(/[ ,]/)[0];
	const summary = [`共 ${list.length} 部`, completed > 0 && `${completed} 部已完结`, latest && `最近更新 ${latest}`].filter(Boolean).join(" · ");

	return (
		<div className="h-full min-h-0 overflow-y-auto overscroll-contain">
			<div className="mx-auto flex w-full max-w-[72rem] flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
				<header className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3 border-b border-border pb-5">
					<div>
						<h1 className="font-serif text-[30px] leading-tight text-primary">我的作品</h1>
						<p className="mt-1.5 text-[12.5px] text-muted-foreground">{summary}</p>
					</div>
					<div className="flex flex-wrap items-center gap-2.5">
						<div role="group" aria-label="作品展示方式" className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-[3px]">
							{([["grid", "卡片", Grid2x2], ["list", "列表", List]] as const).map(([value, label, Icon]) => {
								const active = view === value;
								return (
									<button
										key={value}
										type="button"
										aria-pressed={active}
										onClick={() => setView(value)}
										className={cn(
											"inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] transition-all",
											active
												? "bg-surface font-semibold text-primary shadow-sm ring-1 ring-foreground/5"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<Icon size={14} aria-hidden="true" />{label}
									</button>
								);
							})}
						</div>
						<Button onClick={() => setCreateOpen(true)}>
							<Plus aria-hidden="true" /> 创建作品
						</Button>
					</div>
				</header>

				{list.length === 0 ? (
					<p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
						还没有作品。创建一部，从设定年代与地域开始。
					</p>
				) : grid ? (
					<ul className="grid gap-[18px] md:grid-cols-2">
						{list.map((work) => (
							<li key={work.id} className="min-w-0">
								<article className="flex h-full min-w-0 gap-[18px] rounded-xl border border-border bg-surface p-4 shadow-sm transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-[var(--line-strong)] hover:shadow-md focus-within:border-primary/40">
									<Link
										href={`/projects/${work.id}`}
										aria-label={`打开《${work.name}》`}
										className="shrink-0 self-start rounded-[5px] transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
									>
										<WorkCover projectId={work.id} coverId={work.coverId} name={work.name} className="w-[138px]" />
									</Link>
									<div className="flex min-w-0 flex-1 flex-col pt-0.5">
										<div className="flex min-h-5 flex-wrap items-center gap-1.5">
											<WorkFlags work={work} />
											<Badge variant="outline">第 {work.version} 版</Badge>
										</div>
										<Link
											href={`/projects/${work.id}`}
											className="mt-2.5 break-words font-serif text-[22px] leading-[1.3] font-semibold tracking-[0.01em] text-foreground transition-colors hover:text-primary"
										>
											{work.name}
										</Link>
										<p className="mt-1.5 text-xs text-muted-foreground">更新于 {work.updatedAtLabel}</p>
										<div className="mt-auto flex items-center gap-1 border-t border-border/70 pt-3">
											<BookDesignLinks projectId={work.id} />
											<Link
												href={`/projects/${work.id}`}
												className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
											>
												进入创作 <ArrowRight size={13} aria-hidden="true" />
											</Link>
										</div>
									</div>
								</article>
							</li>
						))}
					</ul>
				) : (
					<ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
						{list.map((work) => (
							<li
								key={work.id}
								className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-x-4 gap-y-2 px-3.5 py-3 transition-colors hover:bg-secondary/40 sm:grid-cols-[44px_minmax(0,1fr)_auto] sm:px-4"
							>
								<Link
									href={`/projects/${work.id}`}
									aria-label={`打开《${work.name}》`}
									className="block rounded-[3px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
								>
									<WorkCover projectId={work.id} coverId={work.coverId} name={work.name} compact className="w-11" />
								</Link>
								<div className="flex min-w-0 flex-col gap-1">
									<div className="flex min-w-0 flex-wrap items-center gap-2">
										<Link
											href={`/projects/${work.id}`}
											className="max-w-full truncate font-serif text-base leading-[1.35] font-semibold text-foreground transition-colors hover:text-primary"
										>
											{work.name}
										</Link>
										<WorkFlags work={work} />
										<Badge variant="outline">第 {work.version} 版</Badge>
									</div>
									<p className="truncate text-[11.5px] text-muted-foreground">更新于 {work.updatedAtLabel}</p>
								</div>
								<div className="col-start-2 flex flex-wrap items-center gap-1 sm:col-start-auto">
									<BookDesignLinks projectId={work.id} variant="boxed" />
									<Link
										href={`/projects/${work.id}`}
										aria-label="进入创作"
										className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
									>
										<ChevronRight size={16} aria-hidden="true" />
									</Link>
								</div>
							</li>
						))}
					</ul>
				)}
			</div>

			<CreateProjectDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={onCreated} />
		</div>
	);
}
