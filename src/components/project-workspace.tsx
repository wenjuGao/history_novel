"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { ArrowLeft, BookOpenText, CheckCircle2, Folder, LoaderCircle, Route, ScrollText } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StoryProvider } from "@/components/story-provider";
import { BookDesignLinks } from "@/components/book-design-links";
import { WorkCover } from "@/components/work-cover";
import type { ProjectSummary } from "@/components/create-project-dialog";

type ProjectValue = {
	project: ProjectSummary;
};

const ProjectContext = createContext<ProjectValue | null>(null);

export function useProject() {
	const value = useContext(ProjectContext);
	if (!value) throw new Error("useProject 必须在 ProjectWorkspace 内使用。");
	return value;
}

const stepTabs = [
	{ num: "01", key: "scope", title: "创作设想" },
	{ num: "02", key: "proposals", title: "故事构思" },
	{ num: "03", key: "outline", title: "章节规划" },
	{ num: "04", key: "chapters", title: "正文创作" },
	{ num: "05", key: "publish", title: "投稿发布" },
] as const;

const materials = [
	{ slug: "people", name: "人物库", icon: Folder },
	{ slug: "events", name: "历史事件", icon: Route },
	{ slug: "references", name: "参考资料", icon: ScrollText },
	{ slug: "persons", name: "人物设定", icon: BookOpenText },
] as const;

/** 作品域布局：URL 中的作品 ID 为唯一真源，切作品整树重建（StoryProvider key）。 */
export function ProjectWorkspace({
	project,
	updatedAtLabel,
	children,
}: {
	project: ProjectSummary;
	/** 服务端格式化的更新时间，避免客户端 hydration 差异。 */
	updatedAtLabel: string;
	children: ReactNode;
}) {
	const pathname = usePathname();
	const router = useRouter();
	const base = `/projects/${project.id}`;
	// 完结状态是本机的一个开关：本地先落，服务端刷新只为把首页与布局的派生值一并带上。
	const [status, setStatus] = useState(project.status);
	const [savingStatus, setSavingStatus] = useState(false);
	const toggleStatus = useCallback(async () => {
		const next = status === "completed" ? "serializing" : "completed";
		setSavingStatus(true);
		try {
			const response = await fetch(`/api/projects/${project.id}/status`, {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ status: next }),
			});
			const result = (await response.json()) as { project?: { status: ProjectSummary["status"] }; error?: string };
			if (!response.ok || !result.project) throw new Error(result.error ?? "作品状态更新失败。");
			setStatus(result.project.status);
			router.refresh();
			toast.success(next === "completed" ? "已标记为完结：剧情提案回到全部已采用事件，不再分段。" : "已撤回为连载中：可按起止年份分段选择事件。");
		} catch (cause) {
			toast.error(cause instanceof Error ? cause.message : "作品状态更新失败。");
		} finally {
			setSavingStatus(false);
		}
	}, [project.id, router, status]);

	function tabHref(key: (typeof stepTabs)[number]["key"]) {
		if (key === "chapters") return `${base}/chapters`;
		if (key === "publish") return `${base}/publish`;
		return `${base}/setup/${key}`;
	}

	function tabActive(key: (typeof stepTabs)[number]["key"]) {
		if (key === "proposals") return pathname === `${base}/setup/proposals` || pathname === `${base}/setup/arc`;
		if (key === "chapters" || key === "publish") return pathname.startsWith(`${base}/${key}`);
		return pathname === `${base}/setup/${key}`;
	}

	return (
		<ProjectContext.Provider value={{ project: { ...project, status } }}>
			<StoryProvider key={project.id} projectId={project.id}>
				<div className="flex h-full min-h-0 flex-col">
					<header className="shrink-0 border-b border-border bg-[color-mix(in_oklab,var(--surface)_82%,var(--background))]">
						<div className="flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2 px-4 pt-3 pb-2.5 sm:px-6">
							<div className="flex min-w-0 items-center gap-2.5">
								<WorkCover projectId={project.id} coverId={project.coverId} name={project.name} compact className="w-[26px] rounded-[2px] shadow-[0_4px_6px_-3px_rgba(20,30,28,0.45),0_0_0_1px_rgba(20,30,28,0.1)]" />
								<div className="flex min-w-0 flex-col">
									<h1 className="truncate font-serif text-base leading-[1.3] font-semibold text-foreground">{project.name}</h1>
									<p className="text-[10.5px] text-muted-foreground">
										第 {project.version} 版 · 更新于 {updatedAtLabel}
									</p>
								</div>
							</div>
							<div className="flex flex-wrap items-center gap-1">
								<BookDesignLinks projectId={project.id} variant="ghost" className="[&_a]:text-muted-foreground [&_a:hover]:bg-primary/10 [&_a:hover]:text-primary [&_a[aria-current=page]]:bg-muted [&_a[aria-current=page]]:text-foreground" />
								<Button
									size="sm"
									variant="ghost"
									disabled={savingStatus}
									title={status === "completed" ? "撤回完结状态，恢复按起止年份分段选事件。" : "标记完结后，剧情提案不再按起止分段选取事件。"}
									onClick={() => void toggleStatus()}
									className="text-muted-foreground hover:bg-primary/10 hover:text-primary"
								>
									{savingStatus ? <LoaderCircle size={14} className="animate-spin" /> : <CheckCircle2 size={14} aria-hidden="true" />}
									{status === "completed" ? "已完结 · 撤回" : "标记为完结"}
								</Button>
								<span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />
								<Button asChild size="sm" variant="ghost" className="text-muted-foreground hover:bg-primary/10 hover:text-primary">
									<Link href="/">
										<ArrowLeft size={14} aria-hidden="true" />返回我的作品
									</Link>
								</Button>
							</div>
						</div>
						<div className="flex min-w-0 items-end gap-4 overflow-x-auto px-4 sm:px-6">
							<nav aria-label="作品步骤导航" className="min-w-0">
								<ol className="flex items-stretch gap-0.5">
									{stepTabs.map((tab) => {
										const active = tabActive(tab.key);
										return (
											<li key={tab.key}>
												<Link
													href={tabHref(tab.key)}
													aria-current={active ? "page" : undefined}
													className={cn(
														"relative inline-flex h-[38px] items-center gap-1.5 rounded-t-[7px] px-3 text-[13px] whitespace-nowrap transition-colors",
														active
															? "font-semibold text-primary after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-t-sm after:bg-primary"
															: "text-muted-foreground hover:bg-secondary/45 hover:text-foreground",
													)}
												>
													<span className={cn("font-mono text-[10px] tracking-[0.02em]", active ? "text-primary/75" : "text-muted-foreground/70")}>
														{tab.num}
													</span>
													{tab.title}
												</Link>
											</li>
										);
									})}
								</ol>
							</nav>
							<div className="ml-auto flex shrink-0 items-center gap-1 pb-[7px]" aria-label="作品资料">
								<span className="mr-1 text-[10px] tracking-[0.16em] text-muted-foreground/70">资料</span>
								{materials.map((material) => {
									const active = pathname.endsWith(`/${material.slug}`);
									const Icon = material.icon;
									return (
										<Link
											key={material.slug}
											href={`${base}/setup/${material.slug}`}
											aria-current={active ? "page" : undefined}
											className={cn(
												"inline-flex h-[27px] items-center gap-1.5 rounded-[7px] px-2.5 text-xs whitespace-nowrap transition-[background,color,box-shadow]",
												active
													? "bg-primary/10 font-semibold text-primary ring-1 ring-primary/25 ring-inset"
													: "text-muted-foreground hover:bg-secondary hover:text-foreground",
											)}
										>
											<Icon size={13} strokeWidth={1.9} aria-hidden="true" />{material.name}
										</Link>
									);
								})}
							</div>
						</div>
					</header>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
				</div>
			</StoryProvider>
		</ProjectContext.Provider>
	);
}
