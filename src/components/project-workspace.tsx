"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { BookOpenText, LoaderCircle, Send } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StoryProvider } from "@/components/story-provider";
import { BookDesignLinks } from "@/components/book-design-links";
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

const steps = [
	{ slug: "scope", title: "创作设想" },
	{ slug: "proposals", title: "故事构思" },
	{ slug: "outline", title: "章节规划" },
];
const materials = [
	["people", "人物库"],
	["events", "历史事件"],
	["references", "参考资料"],
	["persons", "人物设定"],
];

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

	return (
		<ProjectContext.Provider value={{ project: { ...project, status } }}>
			<StoryProvider key={project.id} projectId={project.id}>
				<div className="flex h-full min-h-0 flex-col">
					<header className="flex shrink-0 flex-col gap-2.5 border-b border-border bg-surface px-6 py-3">
						<div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
							<div className="flex min-w-0 items-center gap-2.5">
								<span className="grid size-8 shrink-0 place-items-center rounded-sm bg-primary font-serif text-[13px] text-primary-foreground">稿</span>
								<div className="flex min-w-0 flex-col">
									<h1 className="truncate font-serif text-[16px] leading-tight text-foreground">{project.name}</h1>
									<p className="text-[11px] text-muted-foreground">
										第 {project.version} 版 · 更新于 {updatedAtLabel}
									</p>
								</div>
							</div>
							<div className="flex flex-wrap items-center gap-2">
								<BookDesignLinks projectId={project.id} />
								<Button
									size="sm"
									variant="outline"
									disabled={savingStatus}
									title={status === "completed" ? "撤回完结状态，恢复按起止年份分段选事件。" : "标记完结后，剧情提案不再按起止分段选取事件。"}
									onClick={() => void toggleStatus()}
								>
									{savingStatus ? <LoaderCircle size={14} className="animate-spin" /> : null}
									{status === "completed" ? "已完结 · 撤回" : "标记为完结"}
								</Button>
								<Link
									href="/"
									className="shrink-0 rounded-sm border border-border px-2.5 py-1 text-[12px] text-foreground transition-colors hover:bg-muted"
								>
									返回我的作品
								</Link>
							</div>
						</div>
						<nav aria-label="作品步骤导航">
							<ol className="flex min-w-0 items-center gap-1 overflow-x-auto">
								{steps.map((step, index) => {
									const href = `${base}/setup/${step.slug}`;
									const active = pathname === href || (step.slug === "proposals" && pathname === base + "/setup/arc");
									return (
										<li key={step.slug} className="flex items-center gap-1">
											<Link
												href={href}
												aria-current={active ? "page" : undefined}
												className={cn(
													"flex items-center gap-1.5 whitespace-nowrap rounded-sm px-2.5 py-1.5 text-[12px] transition-colors",
													active
														? "bg-primary/10 font-medium text-primary ring-1 ring-primary/25 ring-inset"
														: "text-muted-foreground hover:bg-muted hover:text-foreground",
												)}
											>
												<span className="font-mono text-[10px]">{String(index + 1).padStart(2, "0")}</span>
												{step.title}
											</Link>
											<span aria-hidden className="text-[10px] text-muted-foreground/60">
												›
											</span>
										</li>
									);
								})}
								<li>
									<Link
										href={`${base}/chapters`}
										aria-current={pathname.startsWith(`${base}/chapters`) ? "page" : undefined}
										className={cn(
											"flex items-center gap-1.5 whitespace-nowrap rounded-sm px-2.5 py-1.5 text-[12px] transition-colors",
											pathname.startsWith(`${base}/chapters`)
												? "bg-primary/10 font-medium text-primary ring-1 ring-primary/25 ring-inset"
												: "text-muted-foreground hover:bg-muted hover:text-foreground",
										)}
									>
										<BookOpenText size={14} strokeWidth={1.8} />
										04 正文创作
									</Link>
								</li>
								<li>
									<Link
										href={`${base}/publish`}
										aria-current={pathname.startsWith(`${base}/publish`) ? "page" : undefined}
										className={cn(
											"flex items-center gap-1.5 whitespace-nowrap rounded-sm px-2.5 py-1.5 text-[12px] transition-colors",
											pathname.startsWith(`${base}/publish`)
												? "bg-primary/10 font-medium text-primary ring-1 ring-primary/25 ring-inset"
												: "text-muted-foreground hover:bg-muted hover:text-foreground",
										)}
									>
										<Send size={14} strokeWidth={1.8} />
										05 投稿发布
									</Link>
								</li>
								<li className="ml-auto flex items-center gap-1 border-l pl-3">
									{materials.map(([slug, name]) => (
										<Link
											key={slug}
											href={base + "/setup/" + slug}
											className={cn(
												"whitespace-nowrap rounded px-2 py-1 text-xs hover:bg-muted",
												pathname.endsWith("/" + slug) ? "bg-muted text-primary" : "text-muted-foreground",
											)}
										>
											{name}
										</Link>
									))}
								</li>
							</ol>
						</nav>
					</header>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
				</div>
			</StoryProvider>
		</ProjectContext.Provider>
	);
}
