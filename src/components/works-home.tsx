"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, LayoutGrid, List, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CreateProjectDialog, type ProjectSummary } from "@/components/create-project-dialog";
import { BookDesignLinks } from "@/components/book-design-links";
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

	return (
		<div className="h-full min-h-0 overflow-y-auto overscroll-contain">
			<div className="mx-auto flex w-full max-w-[72rem] flex-col gap-5 px-4 py-6 sm:px-6 sm:py-8">
				<header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-border pb-4">
					<h1 className="font-serif text-[30px] leading-tight text-primary">我的作品</h1>
					<div className="flex flex-wrap items-center gap-2 sm:gap-3">
						<div role="group" aria-label="作品展示方式" className="flex gap-0.5 rounded-lg border border-border bg-muted/50 p-0.5">
							<Button type="button" size="sm" variant={grid ? "secondary" : "ghost"} aria-pressed={grid} onClick={() => setView("grid")}>
								<LayoutGrid aria-hidden="true" /> 卡片
							</Button>
							<Button type="button" size="sm" variant={grid ? "ghost" : "secondary"} aria-pressed={!grid} onClick={() => setView("list")}>
								<List aria-hidden="true" /> 列表
							</Button>
						</div>
						<Button size="sm" onClick={() => setCreateOpen(true)}>
							<Plus aria-hidden="true" /> 创建作品
						</Button>
					</div>
				</header>

				{list.length === 0 ? (
					<p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
						还没有作品。创建一部，从设定年代与地域开始。
					</p>
				) : (
					<ul className={grid
						? "grid gap-3 md:grid-cols-2 xl:grid-cols-3"
						: "divide-y divide-border rounded-lg border border-border bg-surface"}>
						{list.map((work) => (
							<li key={work.id} className={cn(
								"flex min-w-0 gap-2",
								grid ? "flex-col rounded-lg border border-border bg-surface p-4 shadow-sm" : "flex-wrap items-center px-3 py-2.5",
							)}>
								<Link
									href={`/projects/${work.id}`}
									className={cn(
										"grid min-w-0 flex-1 items-center gap-x-3 rounded-md transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
										grid
											? "grid-cols-[auto_minmax(0,1fr)] gap-y-3"
											: "basis-56 grid-cols-[auto_minmax(0,1fr)] gap-y-1.5 sm:grid-cols-[auto_minmax(0,1fr)_auto]",
									)}
								>
									<span className={cn("grid place-items-center rounded-md bg-primary/10 text-primary", grid ? "size-11" : "size-8")}>
										{work.coverId ? (
											<Image src={`/api/projects/${work.id}/book-design?cover=${work.coverId}`} alt="" width={32} height={48} unoptimized className="size-full rounded-md object-contain" />
										) : <BookOpen className={grid ? "size-5" : "size-4"} aria-hidden="true" />}
									</span>
									<span className="flex min-w-0 flex-col gap-0.5">
										<strong className={cn("break-words font-serif text-foreground", grid ? "text-lg" : "text-sm")}>{work.name}</strong>
										<small className="text-xs text-muted-foreground">
											第 {work.version} 版 · 更新于 {work.updatedAtLabel}
										</small>
									</span>
									<span className={cn(
										"flex flex-wrap items-center gap-1.5",
										grid ? "col-span-2 border-t border-border pt-3" : "col-start-2 sm:col-start-auto",
									)}>
										{work.status === "completed" && <Badge variant="secondary">已完结</Badge>}
										<Badge variant={work.entry === "chapters" ? "success" : "outline"}>
											{entryLabel[work.entry]}
										</Badge>
									</span>
								</Link>
								<BookDesignLinks projectId={work.id} />
							</li>
						))}
					</ul>
				)}
			</div>

			<CreateProjectDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={onCreated} />
		</div>
	);
}
