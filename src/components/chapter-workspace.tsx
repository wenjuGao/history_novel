"use client";

import { ChapterNarration } from "./chapter-narration";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
	AlertTriangle,
	ArrowDown,
	ArrowRight,
	ArrowUp,
	BookOpen,
	Check,
	CheckCircle2,
	ChevronDown,
	ChevronRight,
	ChevronUp,
	CircleStop,
	Download,
	FileText,
	History,
	Layers,
	List,
	ListChecks,
	LoaderCircle,
	Maximize2,
	Minimize2,
	PencilLine,
	Plus,
	RefreshCw,
	RotateCcw,
	Save,
	Sparkles,
	Trash2,
	Volume2,
	Wand2,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useStory, type Chapter, type ChapterBackup, type ChapterDraft, type StoryStateEntry } from "@/components/story-provider";
import { ChapterSelectionEditor } from "@/components/chapter-selection-editor";
import { useProject } from "@/components/project-workspace";
import { StoryThreadsPanel } from "@/components/panels/story-threads-panel";
import { isThreadMarker, threadIssues, threadMarker, threadPhaseNames, threadTasks } from "@/lib/story-threads";
import { cn } from "@/lib/utils";
import { MAX_PLAN_CHAPTERS } from "@/lib/plan-limits";
import { prefillChapterState } from "@/lib/chapter-prefill";

const READING_SIZES = { cozy: "15px", book: "17px", large: "19px" } as const;
type ReadingSize = keyof typeof READING_SIZES;

const sizeLabel: Record<ReadingSize, string> = { cozy: "小", book: "中", large: "大" };

const statusLabel: Record<string, { text: string; variant: "success" | "warning" | "secondary" }> = {
	accepted: { text: "已接受", variant: "success" },
	draft: { text: "待人工审阅", variant: "warning" },
	generating: { text: "生成中", variant: "secondary" },
	"failed-or-unknown": { text: "状态未知", variant: "warning" },
};

// 队列只是将既有的「生成本章 / 接受本章」两步按目录顺序串起来，仍是逐章单独请求。
const queuePhaseLabel: Record<string, string> = {
	waiting: "等待本章落库",
	generating: "生成本章中",
	accepting: "自动接受中",
};

function GenerationProgress({
	characters,
	updatedAt,
	onOpenReading,
}: {
	characters: number;
	updatedAt: string;
	onOpenReading?: () => void;
}) {
	return (
		<div role="status" className="flex flex-col gap-[7px]" aria-label="章节生成进度">
			<div className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
				<div className="animate-generate-slide h-full w-1/3 rounded-full bg-primary/70" />
			</div>
			<p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] leading-relaxed text-muted-foreground">
				<span className="inline-flex items-center gap-1.5">
					<span className="size-1.5 animate-pulse rounded-full bg-primary ring-2 ring-primary/15" aria-hidden />
					正在生成
				</span>
				<span>· 已保存 {characters.toLocaleString()} 字符</span>
				<span>· 最近保存 {new Date(updatedAt).toLocaleTimeString("zh-CN")}</span>
				{onOpenReading && (
					<>
						<span>·</span>
						<button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={onOpenReading}>
							到正文页逐字预览
						</button>
					</>
				)}
			</p>
		</div>
	);
}

function StreamingBody({ text, fontSize }: { text: string; fontSize: string }) {
	const containerRef = useRef<HTMLDivElement>(null);
	const shownRef = useRef(0);
	const [shown, setShown] = useState(() => Math.max(0, text.length - 400));

	useEffect(() => {
		if (shownRef.current === 0) shownRef.current = Math.max(0, text.length - 400);
		const timer = setInterval(() => {
			const target = text.length;
			const current = shownRef.current;
			if (current >= target) return;
			const step = Math.max(2, Math.ceil((target - current) / 24));
			shownRef.current = Math.min(target, current + step);
			setShown(shownRef.current);
			const container = containerRef.current;
			if (container) container.scrollTop = container.scrollHeight;
		}, 40);
		return () => clearInterval(timer);
	}, [text.length]);

	return (
		<div
			ref={containerRef}
			className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap font-serif text-foreground tracking-[0.012em]"
			style={{ fontSize, lineHeight: 1.92 }}
			aria-label="生成中的正文逐字预览"
			aria-live="polite"
		>
			{text.slice(0, shown)}
			{shown < text.length && <span className="animate-pulse text-primary" aria-hidden>▌</span>}
		</div>
	);
}

function Prose({
	text,
	fontSize,
	label,
	className,
}: {
	text: string;
	fontSize: string;
	label?: string;
	className?: string;
}) {
	const paragraphs = text
		.replace(/\r\n?/g, "\n")
		.split(/\n+/)
		.map((line) => line.trim())
		.filter(Boolean);
	return (
		<div
			className={cn("flex flex-col gap-[14px] whitespace-pre-wrap font-serif tracking-[0.012em] text-foreground", className)}
			style={{ fontSize, lineHeight: 1.92 }}
			aria-label={label}
		>
			{paragraphs.map((paragraph, index) => (
				<p key={index} className="m-0 break-words text-indent-[2em]">
					{paragraph}
				</p>
			))}
		</div>
	);
}

function TokenLine({ draft }: { draft: ChapterDraft }) {
	return (
		<p className="flex flex-wrap gap-x-1.5 text-[10.5px] leading-relaxed text-muted-foreground/80">
			<span>Token：{draft.promptTokens ?? "—"} 输入 / {draft.completionTokens ?? "—"} 输出</span>
			<span aria-hidden>·</span>
			<span>
				{draft.actualCostCny === null
					? "不折算人民币；用量以控制台为准"
					: `标价估算 ¥${draft.actualCostCny.toFixed(3)} · 用量以控制台为准`}
			</span>
			{draft.errorMessage ? (
				<>
					<span aria-hidden>·</span>
					<span>{draft.errorMessage}</span>
				</>
			) : null}
		</p>
	);
}

export function ChapterWorkspace({
	projectId,
	initialChapterId,
	initialView,
}: {
	projectId: string;
	/** 直达正文时定位的章节 ID；须已在服务端校验归属。 */
	initialChapterId?: string;
	initialView?: "outline" | "reading";
}) {
	const story = useStory();
	const { project } = useProject();
	const { data, plan, status } = story;
	const [view, setView] = useState<"outline" | "reading">(initialView ?? "outline");
	const [focused,setFocused] = useState(false);
	const [readingSize, setReadingSize] = useState<ReadingSize>("book");
	const [activeId, setActiveId] = useState<string | null>(null);
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});
	const [tocOpen, setTocOpen] = useState(true);
	// 正文视图的章节目录固定在左侧，切章时右侧正文要自己回到顶部，而不是跟着页面停在原处。
	const contentTop = useRef<HTMLDivElement | null>(null);
	const [planning, setPlanning] = useState(false);
	const [planTransfer, setPlanTransfer] = useState(false);
	const [planError, setPlanError] = useState("");
	const [selected, setSelected] = useState<Record<string, boolean>>({});
	const [queueConfirmed, setQueueConfirmed] = useState(false);
	// REQ-060：正文重生成会覆盖已有正文（服务端先归档），需要单独一次覆盖确认。
	const [bodyRegenConfirmed, setBodyRegenConfirmed] = useState(false);
	const [bodyRegenAutoAccept, setBodyRegenAutoAccept] = useState(false);
	const [planRegenConfirmed, setPlanRegenConfirmed] = useState(false);
	const [approvalConfirmed, setApprovalConfirmed] = useState(false);

	useEffect(() => {
		setActiveId((current) => {
			if (current && plan?.chapters.some((chapter) => chapter.id === current)) return current;
			if (initialChapterId && plan?.chapters.some((chapter) => chapter.id === initialChapterId)) {
				return initialChapterId;
			}
			return plan?.chapters.find(c=>!data?.chapters.some(d=>d.chapterId===c.id&&d.status==="accepted"))?.id ?? plan?.chapters[0]?.id ?? null;
		});
	}, [plan, initialChapterId,data]);

	// 切章只重置右栏自身的滚动位置：目录与正文各自滚动，页面滚动量不参与。
	useEffect(() => {
		contentTop.current?.scrollTo({ top: 0 });
	}, [activeId]);

	if (status === "loading") {
		return (
			<div className="flex flex-col gap-3" role="status" aria-label="正在读取章节稿">
				<Skeleton className="h-10" />
				<Skeleton className="h-64" />
			</div>
		);
	}

	if (status === "failed") {
		return (
			<Alert variant="destructive">
				<AlertDescription>{story.error}</AlertDescription>
			</Alert>
		);
	}

	if (!plan || !data) {
		return (
			<p className="text-[13px] leading-relaxed text-muted-foreground">
				还没有章节。<Link className="underline" href={`/projects/${projectId}/setup/outline`}>先规划第一批章节 →</Link>
			</p>
		);
	}

	const drafts = new Map(data.chapters.map((chapter) => [chapter.chapterId, chapter]));
	const chapters = plan.chapters;
	const activeChapter = plan.chapters.find((chapter) => chapter.id === activeId) ?? null;
	const activeThreadTasks = activeChapter ? threadTasks(plan.threads ?? [], activeChapter.id) : [];

	// 点目录项一律把正文栏滚回顶部，包括重复点选当前章；换章由 effect 兜住上一章/下一章等入口。
	function selectChapter(chapterId: string) {
		setActiveId(chapterId);
		contentTop.current?.scrollTo({ top: 0 });
	}

	// 队列可入队的章节：还没有正文，或已有完整草稿待接受；生成中、已接受与中断章仍走各自的单章操作。
	function queueableReason(chapterId: string): string | null {
		const draft = drafts.get(chapterId);
		if (!draft) return null;
		if (draft.status === "draft") return null;
		if (draft.status === "generating") return "本章正在生成，完成后可入队。";
		if (draft.status === "accepted") return "本章已接受，无需入队。";
		return "本章生成中断或状态未知，请先在目录内核对并继续生成。";
	}

	const orderedQueueable = chapters.filter((chapter) => !queueableReason(chapter.id)).map((chapter) => chapter.id);
	const selectedIds = chapters.filter((chapter) => selected[chapter.id] === true).map((chapter) => chapter.id);
	// 多选框同时服务批量生成与两类重新生成，因此启动队列时按可入队条件过滤，而不是禁止勾选。
	const queueSelection = selectedIds.filter((chapterId) => !queueableReason(chapterId));

	// 服务端顺序门禁要求前序章节都已接受；既未接受又不在队列里的前章会让队列在该章停下。
	function hasUnresolvedPrevious(index: number) {
		return !chapters.slice(0, index).every((previous) => {
			const prior = drafts.get(previous.id);
			return Boolean(prior && prior.status === "accepted" && prior.needsReview !== 1) || selected[previous.id] === true;
		});
	}

	const firstBlockedAt = chapters.findIndex((chapter, index) => selected[chapter.id] === true && hasUnresolvedPrevious(index));
	const queueGate = !story.approvalMatches
		? "本章节目录已改版或计费口径变化，请先在本页重新确认方案。"
		: story.dirty
			? "有未保存的目录修改；请先保存章节目录再启动队列。"
			: story.hasRunningChapter || story.busyChapter !== null
				? "已有章节正在生成，请等待本次任务结束。"
				: story.evidenceIssues.length > 0 || story.data?.proposalIssue
					? "方案仍依赖待复核证据或提案绑定，请先在左侧核对。"
					: firstBlockedAt >= 0
						? `第 ${firstBlockedAt + 1} 章之前还有既未接受、也未入队的章节，队列会在该章停止。`
						: "";
	const canStartQueue = queueSelection.length > 0 && queueConfirmed && !story.queueRunning && !queueGate;

	function queueMark(chapterId: string) {
		const at = story.queue.ids.indexOf(chapterId);
		if (at < 0 || story.queue.phase === "idle") return null;
		if (at < story.queue.index) return { text: "队列已完成", variant: "success" as const };
		if (at > story.queue.index) {
			return story.queue.phase === "done" || story.queue.phase === "stopped" ? null : { text: "排队中", variant: "secondary" as const };
		}
		if (story.queue.phase === "done") return { text: "队列已完成", variant: "success" as const };
		if (story.queue.phase === "stopped") return { text: "队列停在此章", variant: "warning" as const };
		return { text: queuePhaseLabel[story.queue.phase] ?? "队列处理中", variant: "secondary" as const };
	}

	function toggleSelected(chapterId: string) {
		setSelected((current) => ({ ...current, [chapterId]: !current[chapterId] }));
	}

	function selectAllQueueable() {
		setSelected(Object.fromEntries(orderedQueueable.map((chapterId) => [chapterId, true])));
	}

	function clearSelection() {
		setSelected({});
	}

	function selectAll() {
		setSelected(Object.fromEntries(chapters.map((chapter) => [chapter.id, true])));
	}

	function startQueue() {
		if (!canStartQueue) return;
		// 队列只处理可入队章节：即便作者在多选后改了目录，也不把生成中/已接受的章混进请求。
		setActiveId(queueSelection[0]);
		void story.startQueue(queueSelection, { autoAccept: queueConfirmed });
	}

	// REQ-060：正文重生成的可覆盖范围——已有可覆盖草稿（待审阅或已接受）的章节。
	// 没有正文的章节谈不上覆盖，生成中与中断章各有自己的恢复入口，不能被整章覆盖掉。
	function overwriteReason(chapterId: string): string | null {
		const draft = drafts.get(chapterId);
		if (!draft) return "本章还没有已保存正文，直接用「生成本章」即可。";
		if (draft.status === "generating") return "本章正在生成，请等待本次任务结束。";
		if (draft.status === "failed-or-unknown") return "本章生成中断或状态未知，请先从已保存处继续生成或人工补全。";
		return null;
	}

	const orderedOverwritable = chapters.filter((chapter) => !overwriteReason(chapter.id)).map((chapter) => chapter.id);
	// 「全部」按目录顺序取全部章节：已有正文的覆盖重写（旧文归档），还没有正文的直接生成。
	const allChapterIds = chapters.map((chapter) => chapter.id);
	const firstBodyBlockedAt = chapters.findIndex(
		(chapter, index) => selectedIds.includes(chapter.id) && hasUnresolvedPrevious(index),
	);
	const regenGate = !story.approvalMatches
		? "本章节目录已改版或模型与计费口径变化，请先在本页重新确认方案。"
		: story.dirty
			? "有未保存的目录修改；请先保存章节目录，再发起重新生成。"
			: story.hasRunningChapter || story.busyChapter !== null
				? "已有章节正在生成，请等待本次任务结束。"
				: story.evidenceIssues.length > 0 || story.data?.proposalIssue
					? "方案仍依赖待复核证据或提案绑定，请先在左侧核对。"
					: "";
	const canRegen = (ids: string[]) => ids.length > 0 && !regenGate && !story.queueRunning && !story.planQueue.running;

	function selectAllOverwritable() {
		setSelected(Object.fromEntries(orderedOverwritable.map((chapterId) => [chapterId, true])));
	}

	function startBodyRegenerate(ids: string[]) {
		if (!canRegen(ids) || !bodyRegenConfirmed) return;
		setActiveId(ids[0]);
		void story.startQueue(ids, { regenerate: true, autoAccept: bodyRegenAutoAccept });
	}

	function startPlanRegenerate(ids: string[]) {
		if (!canRegen(ids) || !planRegenConfirmed) return;
		void story.regenerateChapterPlans(ids);
	}

	async function confirmPlanHere() {
		if (await story.approvePlan({ allowExternalTransfer: true, evidenceConfirmed: true })) setApprovalConfirmed(false);
	}

	function patchChapter(chapterId: string, patch: Partial<Chapter>) {
		story.updatePlan((current) => ({
			...current,
			chapters: current.chapters.map((item) => (item.id === chapterId ? { ...item, ...patch } : item)),
		}));
	}

	function moveChapter(index: number, delta: number) {
		story.updatePlan((current) => {
			const chapters = [...current.chapters];
			const target = index + delta;
			if (target < 0 || target >= chapters.length) return current;
			[chapters[index], chapters[target]] = [chapters[target], chapters[index]];
			return { ...current, chapters };
		});
	}

	function addChapter(after = plan?.chapters.length ? plan.chapters.length - 1 : -1) {
		story.updatePlan((current) => {
			if (current.chapters.length >= MAX_PLAN_CHAPTERS) return current;
			const id = `chapter-${crypto.randomUUID().slice(0, 8)}`;
			return {
				...current,
				chapters: [
					...current.chapters.slice(0, after + 1),
					{
						id,
						title: "新章节",
						pov: "待定",
						time: "",
						synopsis: "",
						plot: [""],
						historyEvidence: [],
						fiction: ["新增人物、对白及情节均为虚构。"],
						endingHook: "",
					},
					...current.chapters.slice(after + 1),
				],
				scope: { ...current.scope, plannedChapters: current.chapters.length + 1 },
			};
		});
	}

	function removeChapter(chapterId: string) {
		story.updatePlan((current) => ({
			...current,
			chapters: current.chapters.filter((item) => item.id !== chapterId),
			scope: { ...current.scope, plannedChapters: current.chapters.length - 1 },
		}));
	}

	// 基于已保存规划的最后一章（章末钩子、情节节点、史料编号）调用模型生成下一章设定；
	// 结果先进入本地待保存状态，由人工审阅后再保存章节目录。
	async function generateNextChapterPlan() {
		if (!projectId || !plan || planning || story.queueRunning) return;
		if (plan.chapters.length >= MAX_PLAN_CHAPTERS) return;
		if (story.dirty) {
			setPlanError("有未保存的目录修改；请先保存章节目录，再基于已保存的上一章生成。");
			return;
		}
		setPlanning(true);
		setPlanError("");
		try {
			const response = await fetch(`/api/projects/${projectId}/chapter-plan`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ action: "generate", allowExternalTransfer: true }),
			});
			const result = (await response.json()) as {
				chapter?: Omit<Chapter, "id">;
				issues?: string[];
				generatedAt?: string;
				usage?: { promptTokens: number | null; completionTokens: number | null } | null;
				error?: string;
			};
			if (!response.ok) throw new Error(result.error ?? "生成下一章设定失败。");
			if (!result.chapter) throw new Error("模型未返回章节设定。");
			const id = `chapter-${crypto.randomUUID().slice(0, 8)}`;
			const generated = result.chapter;
			story.updatePlan((current) => ({
				...current,
				chapters: [...current.chapters, { ...generated, id }],
				scope: { ...current.scope, plannedChapters: current.chapters.length + 1 },
			}));
			setActiveId(id);
			setExpanded((current) => ({ ...current, [id]: true }));
			const generatedAt = result.generatedAt ? new Date(result.generatedAt).toLocaleString("zh-CN") : "";
			const usageText = result.usage
				? ` · 输入 ${result.usage.promptTokens ?? "?"} / 输出 ${result.usage.completionTokens ?? "?"} Token`
				: "";
			story.setMessage(
				`下一章设定已生成${generatedAt ? `（生成时间 ${generatedAt}）` : ""}${usageText}；请审阅内容后保存章节目录。`,
			);
			if (result.issues?.length) setPlanError(`模型结果提示：${result.issues.join(" ")}`);
		} catch (cause) {
			setPlanError(cause instanceof Error ? cause.message : "生成下一章设定失败。");
		} finally {
			setPlanning(false);
		}
	}

	function exportManuscript() {
		if (!plan) return;
		const title = project.bookTitle ?? (plan.title || "未命名作品");
		const lines: string[] = [`# ${title}`, "", plan.synopsis, ""];
		let exported = 0;
		plan.chapters.forEach((chapter, index) => {
			const draft = drafts.get(chapter.id);
			if (!draft?.content) return;
			exported += 1;
			lines.push(`## 第${index + 1}章 ${chapter.title}`, "", draft.content, "");
		});
		if (!exported) {
			story.setMessage("还没有可导出的章节正文；先生成并接受章节后再导出。");
			return;
		}
		const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = `${title}-${exported}章.md`;
		document.body.append(anchor);
		anchor.click();
		anchor.remove();
		URL.revokeObjectURL(url);
		story.setMessage(`已导出 ${exported} 章正文。`);
	}

	return (
		<div className={cn("flex flex-col gap-3.5", view === "reading" && "min-h-0 flex-1")}>
			<div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
				<div role="group" aria-label="视图切换" className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-[3px]">
					<button
						type="button"
						aria-pressed={view === "outline"}
						onClick={() => setView("outline")}
						className={cn(
							"inline-flex h-[26px] items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
							view === "outline" ? "bg-primary font-semibold text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
						)}
					>
						<List size={13} aria-hidden />目录与批量操作
					</button>
					<button
						type="button"
						aria-pressed={view === "reading"}
						onClick={() => setView("reading")}
						className={cn(
							"inline-flex h-[26px] items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
							view === "reading" ? "bg-primary font-semibold text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
						)}
					>
						<BookOpen size={13} aria-hidden />正文
					</button>
				</div>
				{view === "outline" && plan.chapters.length > 1 && (
					<>
						<span className="h-5 w-px bg-border" aria-hidden />
						<Button
							variant="ghost"
							size="sm"
							className="text-muted-foreground"
							onClick={() => setExpanded(Object.fromEntries(plan.chapters.map((chapter) => [chapter.id, true])))}
						>
							<ChevronDown size={14} aria-hidden />全部展开
						</Button>
						<Button
							variant="ghost"
							size="sm"
							className="text-muted-foreground"
							onClick={() => setExpanded(Object.fromEntries(plan.chapters.map((chapter) => [chapter.id, false])))}
						>
							<ChevronUp size={14} aria-hidden />全部折叠
						</Button>
					</>
				)}
				{view === "reading" && (
					<>
						<span className="h-5 w-px bg-border" aria-hidden />
						<Button
							variant="ghost"
							size="sm"
							className="text-muted-foreground"
							aria-pressed={focused}
							onClick={() => setFocused(!focused)}
						>
							{focused ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
							{focused ? "退出专注" : "专注模式"}
						</Button>
						<div role="group" aria-label="正文字号" className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-[3px]">
							{(Object.keys(READING_SIZES) as ReadingSize[]).map((size) => (
								<button
									type="button"
									key={size}
									onClick={() => setReadingSize(size)}
									aria-pressed={readingSize === size}
									className={cn(
										"inline-flex h-6 min-w-7 items-center justify-center rounded-md px-2 text-[11px] transition-colors",
										readingSize === size
											? "bg-surface font-semibold text-foreground shadow-sm"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{sizeLabel[size]}
								</button>
							))}
						</div>
					</>
				)}
				<div className="ml-auto">
					<Button variant="outline" size="sm" onClick={exportManuscript}>
						<Download size={14} aria-hidden /> 导出全文
					</Button>
				</div>
			</div>

			{((view === "outline" && story.evidenceIssues.length > 0) || story.data?.proposalIssue || story.specNotice) && (
				<div className="mx-auto flex w-full max-w-[980px] flex-col gap-2">
					{view === "outline" && story.evidenceIssues.length > 0 && (
						<Alert variant="destructive">
							<AlertDescription>
								当前方案仍依赖待复核或已失效的证据，生成已被阻止。请先在事件步骤核对或更换依据，再重新确认方案：
								{story.evidenceIssues.join("；")}
							</AlertDescription>
						</Alert>
					)}
					{story.data?.proposalIssue && (
						<Alert variant="destructive">
							<AlertDescription>{story.data.proposalIssue}</AlertDescription>
						</Alert>
					)}
					{story.specNotice && (
						<Alert>
							<AlertDescription>{story.specNotice}</AlertDescription>
						</Alert>
					)}
				</div>
			)}

			{!story.approvalMatches && (
				<div className="mx-auto flex w-full max-w-[980px] flex-col gap-2.5 rounded-[10px] bg-[color-mix(in_oklab,var(--warning)_12%,var(--surface))] px-3.5 py-3 text-[11.5px] leading-relaxed text-[color-mix(in_oklab,var(--warning)_75%,var(--foreground))] ring-1 ring-warning/20">
					<div className="flex flex-wrap items-center gap-2">
						<span className="inline-flex items-center gap-1.5 font-semibold text-warning">
							<AlertTriangle size={14} aria-hidden />写作方案与资料外发未确认
						</span>
						<span className="flex-1" />
						<Link className="font-medium text-primary underline underline-offset-2" href={`/projects/${projectId}/setup/outline`}>
							查看规划
						</Link>
					</div>
					<p>
						生成前请核对章节规划与史料。点击生成会使用百炼额度。
						{story.data?.proposalIssue || story.evidenceIssues.join("；")}
					</p>
					<div className="flex flex-wrap items-center gap-2.5">
						<label className="flex min-w-[220px] flex-1 items-start gap-2 text-[11px] leading-relaxed">
							<Checkbox className="mt-0.5" checked={approvalConfirmed} onCheckedChange={(value) => setApprovalConfirmed(value === true)} />
							<span>已核对当前方案与引用，同意将写作所需的章节、人物及史料发送至百炼</span>
						</label>
						<Button
							size="sm"
							className="ml-auto"
							disabled={
								!approvalConfirmed ||
								story.busy ||
								story.dirty ||
								story.queueRunning ||
								story.evidenceIssues.length > 0 ||
								Boolean(story.data?.proposalIssue)
							}
							onClick={() => void confirmPlanHere()}
						>
							<Check size={13} aria-hidden /> 确认写作方案与资料外发
						</Button>
					</div>
				</div>
			)}

			{view === "outline" && (
				<div className="mx-auto flex w-full max-w-[980px] flex-col gap-3">
					{story.approvalMatches && (
						<div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-surface px-3.5 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground ring-1 ring-border ring-inset">
							<span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
								<CheckCircle2 size={14} className="text-success" aria-hidden />
								写作方案与资料外发已确认
							</span>
							<span>
								第 {data.version} 版
								{data.approval?.approvedAt ? ` · ${new Date(data.approval.approvedAt).toLocaleString("zh-CN")}` : ""}
								· 已核对章节规划与引用
							</span>
							<span className="flex-1" />
							<Link className="font-medium text-primary underline underline-offset-2" href={`/projects/${projectId}/setup/outline`}>
								重新核对
							</Link>
						</div>
					)}

					<section className="flex flex-col rounded-lg border border-border bg-card px-4 py-3 shadow-xs" aria-label="章节生成队列">
						<div className="flex flex-wrap items-center gap-2">
							<h3 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
								<ListChecks size={14} className="text-muted-foreground" aria-hidden />
								批量队列
							</h3>
							<span className="text-[11.5px] text-muted-foreground">
								已选 {selectedIds.length} 章（可入队 {queueSelection.length} 章）· 按目录顺序逐章生成，每章仍是一次独立请求
							</span>
							<div className="ml-auto flex flex-wrap items-center gap-0.5">
								<Button variant="ghost" size="xs" className="text-muted-foreground" disabled={story.queueRunning || chapters.length === 0} onClick={selectAll}>
									全选
								</Button>
								<Button variant="ghost" size="xs" className="text-muted-foreground" disabled={story.queueRunning || orderedQueueable.length === 0} onClick={selectAllQueueable}>
									全选可入队
								</Button>
								<Button variant="ghost" size="xs" className="text-muted-foreground" disabled={story.queueRunning || orderedOverwritable.length === 0} onClick={selectAllOverwritable}>
									全选有正文
								</Button>
								<Button variant="ghost" size="xs" className="text-muted-foreground" disabled={story.queueRunning || selectedIds.length === 0} onClick={clearSelection}>
									清空选择
								</Button>
							</div>
						</div>
						<label className="mt-2 flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
							<Checkbox className="mt-0.5" checked={queueConfirmed} onCheckedChange={(value) => setQueueConfirmed(value === true)} />
							<span>我确认队列在每章草稿完整后立即自动接受该章并固化故事状态；草稿不完整或状态未知的章节会停止队列，不跳过也不重发。</span>
						</label>
						<div className="mt-2.5 flex flex-wrap items-center gap-2">
							<Button size="sm" disabled={!canStartQueue} onClick={startQueue}>
								<ListChecks size={13} aria-hidden /> {story.queueRunning && !story.queue.regenerate ? "队列进行中…" : "批量生成并自动接受"}
							</Button>
							{story.queueRunning && !story.queue.regenerate && (
								<Button variant="outline" size="sm" onClick={story.stopQueue}>
									<CircleStop size={13} aria-hidden /> 停止队列
								</Button>
							)}
							{story.queueRunning && !story.queue.regenerate && (
								<span role="status" className="text-[11px] text-muted-foreground">
									第 {story.queue.index + 1} / {story.queue.ids.length} 章 · {queuePhaseLabel[story.queue.phase] ?? "处理中"}
								</span>
							)}
						</div>
						{!story.queueRunning && selectedIds.length > 0 && queueGate && (
							<p role="status" className="mt-2 text-[11px] leading-relaxed text-warning">
								{queueGate}
							</p>
						)}
						{!story.queue.regenerate && story.queue.reason && (
							<p role="status" className="mt-2 text-[11px] leading-relaxed text-warning">
								{story.queue.reason}
							</p>
						)}
					</section>

					<section className="flex flex-col gap-2.5 rounded-lg border border-border bg-card px-4 py-3 shadow-xs" aria-label="重新生成">
						<div className="flex flex-wrap items-center gap-2">
							<h3 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
								<RefreshCw size={14} className="text-muted-foreground" aria-hidden />
								剧情调整后的重新生成
							</h3>
							<span className="text-[11.5px] text-muted-foreground">
								章纲设定与正文都支持全部重生成或按所选章节重生成；两类调用都严格一次一章，不合并生成。
							</span>
						</div>
						<div className="grid gap-2.5 min-[1020px]:grid-cols-2">
							<div className="flex flex-col gap-2 rounded-[10px] border border-border bg-surface p-3">
								<h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
									<FileText size={14} className="text-muted-foreground" aria-hidden />
									章纲重生成
								</h4>
								<p className="text-[11px] leading-[1.65] text-muted-foreground">
									章纲重生成只重写所选章节的设定（时间、情节节点、史料依据、章末钩子），其余章节原样保留；结果先进入待保存草稿，逐章审阅后由「保存章节目录」产生新版本。
								</p>
								<label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
									<Checkbox className="mt-0.5" checked={planRegenConfirmed} onCheckedChange={(value) => setPlanRegenConfirmed(value === true)} />
									<span>我确认把已核定的史料片段发送到百炼，并按章重写所选章节的章纲设定。</span>
								</label>
								<div className="mt-auto flex flex-wrap items-center gap-1.5 pt-0.5">
									<Button
										size="sm"
										variant="outline"
										disabled={!canRegen(allChapterIds) || !planRegenConfirmed}
										onClick={() => startPlanRegenerate(allChapterIds)}
									>
										<Layers size={13} aria-hidden /> {story.planQueue.running ? "章纲重生成进行中…" : `重生成全部 ${chapters.length} 章章纲`}
									</Button>
									<Button
										size="sm"
										variant="outline"
										disabled={!canRegen(selectedIds) || !planRegenConfirmed}
										onClick={() => startPlanRegenerate(selectedIds)}
									>
										<Layers size={13} aria-hidden /> 重生成所选 {selectedIds.length} 章章纲
									</Button>
									{story.planQueue.running && (
										<Button variant="ghost" size="sm" onClick={story.stopPlanQueue}>
											<CircleStop size={13} aria-hidden /> 停止
										</Button>
									)}
									{story.planQueue.running && (
										<span role="status" className="text-[11px] text-muted-foreground">
											第 {story.planQueue.index + 1} / {story.planQueue.ids.length} 章 · 已重生成 {story.planQueue.done} 章
										</span>
									)}
									{!story.planQueue.running && story.planQueue.done > 0 && (
										<span role="status" className="text-[11px] text-muted-foreground">
											已重生成 {story.planQueue.done} 章章纲，尚未保存。
										</span>
									)}
								</div>
							</div>

							<div className="flex flex-col gap-2 rounded-[10px] border border-border bg-surface p-3">
								<h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
									<BookOpen size={14} className="text-muted-foreground" aria-hidden />
									正文重生成
								</h4>
								<p className="text-[11px] leading-[1.65] text-muted-foreground">
									正文重生成逐章覆盖本章正文，覆盖前旧正文自动归档、可在章节卡片里查看并恢复为上一版；还没有正文的章节按普通生成补齐。重生成会把其后章节标为待复核，因此必须自前往后逐章推进。
								</p>
								<label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
									<Checkbox className="mt-0.5" checked={bodyRegenConfirmed} onCheckedChange={(value) => setBodyRegenConfirmed(value === true)} />
									<span>我确认用新正文覆盖所选章节的已保存正文（覆盖前归档，可恢复），并知悉其后章节会转为待复核。</span>
								</label>
								<label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
									<Checkbox className="mt-0.5" checked={bodyRegenAutoAccept} onCheckedChange={(value) => setBodyRegenAutoAccept(value === true)} />
									<span>我确认每章正文完整后立即自动接受并固化故事状态，队列继续下一章；不勾选时队列在第一章重生成后停下，等人工审阅接受。</span>
								</label>
								<div className="mt-auto flex flex-wrap items-center gap-1.5 pt-0.5">
									<Button
										size="sm"
										variant="outline"
										disabled={!canRegen(allChapterIds) || !bodyRegenConfirmed}
										onClick={() => startBodyRegenerate(allChapterIds)}
									>
										<RefreshCw size={13} aria-hidden /> {story.queueRunning && story.queue.regenerate ? "正文重生成进行中…" : "重生成全部章节正文"}
									</Button>
									<Button
										size="sm"
										variant="outline"
										disabled={!canRegen(selectedIds) || !bodyRegenConfirmed}
										onClick={() => startBodyRegenerate(selectedIds)}
									>
										<RefreshCw size={13} aria-hidden /> 重生成所选 {selectedIds.length} 章正文
									</Button>
									{story.queueRunning && story.queue.regenerate && (
										<Button variant="ghost" size="sm" onClick={story.stopQueue}>
											<CircleStop size={13} aria-hidden /> 停止
										</Button>
									)}
									{story.queueRunning && story.queue.regenerate && (
										<span role="status" className="text-[11px] text-muted-foreground">
											第 {story.queue.index + 1} / {story.queue.ids.length} 章 · {queuePhaseLabel[story.queue.phase] ?? "处理中"}
										</span>
									)}
								</div>
								{regenGate && <p role="status" className="text-[11px] leading-relaxed text-warning">{regenGate}</p>}
								{!regenGate && firstBodyBlockedAt >= 0 && selectedIds.length > 0 && (
									<p role="status" className="text-[11px] leading-relaxed text-warning">
										第 {firstBodyBlockedAt + 1} 章之前还有既未接受、也未选中的章节，正文重生成会在该章停下。
									</p>
								)}
								{story.queue.regenerate && story.queue.reason && (
									<p role="status" className="text-[11px] leading-relaxed text-warning">
										{story.queue.reason}
									</p>
								)}
							</div>
						</div>
					</section>

					<StoryThreadsPanel />

					{plan.chapters.map((chapter, index) => {
						const draft = drafts.get(chapter.id);
						const previousAccepted = plan.chapters
							.slice(0, index)
							.every((previous) => drafts.get(previous.id)?.status === "accepted");
						const canGenerate =
							story.approvalMatches &&
							!story.dirty &&
							!story.hasRunningChapter &&
							!story.queueRunning &&
							previousAccepted &&
							story.evidenceIssues.length === 0 &&
							!story.data?.proposalIssue;
						const estimate = data.estimate?.chapters.find((item) => item.chapterId === chapter.id);
						const mark = draft ? statusLabel[draft.status] : null;
						const queueNote = queueableReason(chapter.id);
						const queued = queueMark(chapter.id);
						const open = expanded[chapter.id] ?? (chapter.id === activeId || draft?.status === "generating");

						return (
							<Collapsible
								className={cn(
									"overflow-hidden rounded-lg border border-border bg-card shadow-xs",
									activeId === chapter.id && "ring-1 ring-primary/25",
								)}
								key={chapter.id}
								open={open}
								onOpenChange={(value) => setExpanded((current) => ({ ...current, [chapter.id]: value }))}
							>
								<header
									className={cn(
										"flex flex-wrap items-center gap-1.5 px-3 py-2",
										open && "border-b border-border bg-[color-mix(in_oklab,var(--card)_68%,var(--surface))]",
									)}
								>
									<Checkbox
										aria-label={`选中第 ${index + 1} 章`}
										title={queueNote ?? "加入批量生成队列，或作为重新生成的指定章节"}
										checked={selected[chapter.id] === true}
										onCheckedChange={() => toggleSelected(chapter.id)}
									/>
									<CollapsibleTrigger asChild>
										<Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={open ? `折叠第 ${index + 1} 章` : `展开第 ${index + 1} 章`}>
											<ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
										</Button>
									</CollapsibleTrigger>
									<span className="w-5 shrink-0 font-mono text-[11px] tracking-[0.1em] text-muted-foreground/80">
										{String(index + 1).padStart(2, "0")}
									</span>
									<Input
										aria-label={`第 ${index + 1} 章标题`}
										className="h-[30px] min-w-[8rem] flex-1 border-transparent bg-transparent px-1.5 font-serif text-[15px] font-semibold shadow-none hover:border-border hover:bg-surface focus-visible:border-primary focus-visible:bg-surface focus-visible:ring-3 focus-visible:ring-primary/25"
										maxLength={160}
										value={chapter.title}
										onChange={(event) => patchChapter(chapter.id, { title: event.target.value })}
									/>
									<Badge variant={mark?.variant ?? "outline"}>{mark?.text ?? "待生成"}</Badge>
									{queued && <Badge variant={queued.variant}>{queued.text}</Badge>}
									{draft?.needsReview === 1 && <Badge variant="warning">前文变更待复核</Badge>}
									{draft && draft.status !== "generating" && draft.content && (
										<button
											type="button"
											onClick={() => {
												setActiveId(chapter.id);
												setView("reading");
											}}
											className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary underline-offset-2 hover:underline"
										>
											查看正文 <ArrowRight size={12} aria-hidden />
										</button>
									)}
									<div className="ml-auto flex items-center">
										<Button
											variant="ghost"
											size="icon-xs"
											className="size-[25px] text-muted-foreground/70"
											aria-label="上移章节"
											disabled={index === 0 || story.busy || story.queueRunning}
											onClick={() => moveChapter(index, -1)}
										>
											<ArrowUp />
										</Button>
										<Button
											variant="ghost"
											size="icon-xs"
											className="size-[25px] text-muted-foreground/70"
											aria-label="在本章之后插入章节"
											disabled={story.busy || story.queueRunning || plan.chapters.length >= MAX_PLAN_CHAPTERS}
											onClick={() => addChapter(index)}
										>
											<Plus />
										</Button>
										<Button
											variant="ghost"
											size="icon-xs"
											className="size-[25px] text-muted-foreground/70"
											aria-label="下移章节"
											disabled={index === plan.chapters.length - 1 || story.busy || story.queueRunning}
											onClick={() => moveChapter(index, 1)}
										>
											<ArrowDown />
										</Button>
										<Button
											variant="ghost"
											size="icon-xs"
											className="size-[25px] text-muted-foreground/70"
											aria-label="删除章节"
											disabled={plan.chapters.length <= 1 || story.busy || story.queueRunning}
											onClick={() => removeChapter(chapter.id)}
										>
											<Trash2 />
										</Button>
									</div>
								</header>

								<CollapsibleContent className="flex flex-col gap-2.5 px-3.5 pb-3.5 pt-3">
									<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
										<div className="flex flex-col gap-1">
											<label htmlFor={`${chapter.id}-pov`} className="text-[11px] font-semibold text-muted-foreground">视点人物</label>
											<Input
												id={`${chapter.id}-pov`}
												className="h-[30px] px-2 text-xs"
												maxLength={80}
												value={chapter.pov}
												onChange={(event) => patchChapter(chapter.id, { pov: event.target.value })}
											/>
										</div>
										<div className="flex flex-col gap-1">
											<label htmlFor={`${chapter.id}-time`} className="text-[11px] font-semibold text-muted-foreground">时间设定</label>
											<Input
												id={`${chapter.id}-time`}
												className="h-[30px] px-2 text-xs"
												maxLength={160}
												placeholder="如：904 年秋，汴州"
												value={chapter.time ?? ""}
												onChange={(event) => patchChapter(chapter.id, { time: event.target.value })}
											/>
										</div>
										<div className="flex flex-col gap-1">
											<label htmlFor={`${chapter.id}-evidence`} className="text-[11px] font-semibold text-muted-foreground">史料编号</label>
											<Input
												id={`${chapter.id}-evidence`}
												className="h-[30px] px-2 text-xs"
												value={chapter.historyEvidence.join("、")}
												onChange={(event) =>
													patchChapter(chapter.id, {
														historyEvidence: event.target.value
															.split(/[、,，\s]+/)
															.map((item) => item.trim())
															.filter(Boolean),
													})
												}
											/>
										</div>
									</div>
									<div className="flex flex-col gap-1">
										<label htmlFor={`${chapter.id}-synopsis`} className="text-[11px] font-semibold text-muted-foreground">本章叙事任务与梗概</label>
										<Textarea
											id={`${chapter.id}-synopsis`}
											rows={2}
											className="min-h-[52px] resize-y text-xs leading-[1.65]"
											maxLength={4000}
											value={chapter.synopsis}
											onChange={(event) => patchChapter(chapter.id, { synopsis: event.target.value })}
										/>
									</div>
									<div className="flex flex-col gap-1">
										<label htmlFor={`${chapter.id}-plot`} className="text-[11px] font-semibold text-muted-foreground">情节节点（每行一项）</label>
										<Textarea
											id={`${chapter.id}-plot`}
											rows={4}
											className="min-h-[52px] resize-y text-xs leading-[1.65]"
											maxLength={10000}
											value={chapter.plot.join("\n")}
											onChange={(event) => patchChapter(chapter.id, { plot: event.target.value.split("\n").slice(0, 20) })}
										/>
									</div>
									<div className="flex flex-col gap-1">
										<label htmlFor={`${chapter.id}-hook`} className="text-[11px] font-semibold text-muted-foreground">章末钩子</label>
										<Textarea
											id={`${chapter.id}-hook`}
											rows={2}
											className="min-h-[52px] resize-y text-xs leading-[1.65]"
											maxLength={2000}
											value={chapter.endingHook}
											onChange={(event) => patchChapter(chapter.id, { endingHook: event.target.value })}
										/>
									</div>

									<p className="text-[10.5px] text-muted-foreground/80">
										{story.tokenPlan
											? `单章工作量估算 ${(estimate?.tokenAllowance ?? 0).toLocaleString()} Token`
											: `单章费用上限估算 ¥${(estimate?.ceilingCny ?? 0).toFixed(3)}`}
									</p>

									{draft?.status === "generating" && (
										<GenerationProgress
											characters={draft.content.length}
											updatedAt={draft.updatedAt}
											onOpenReading={() => {
												setActiveId(chapter.id);
												setView("reading");
											}}
										/>
									)}

									{draft?.status === "failed-or-unknown" && <InterruptCard draft={draft} compact />}

									{!draft && (
										<div className="flex flex-wrap items-center gap-2">
											<Button
												size="sm"
												disabled={!canGenerate || story.busyChapter !== null}
												onClick={() => void story.runChapter(chapter.id)}
											>
												<Sparkles size={13} aria-hidden /> {story.busyChapter === chapter.id ? "生成中…" : "生成本章"}
											</Button>
											<span className="min-w-[160px] flex-1 text-[11px] leading-relaxed text-muted-foreground">
												生成前请确认写作方案；单章生成同样消耗百炼额度，完整落库后进入「待人工审阅」。
											</span>
										</div>
									)}
									<DraftBackup chapterId={chapter.id} summary={draft} />
								</CollapsibleContent>
							</Collapsible>
						);
					})}

					<div className="flex flex-col gap-2 px-0.5">
						<div className="flex flex-wrap items-center gap-2.5">
							<Button
								variant="outline"
								size="sm"
								disabled={story.busy || story.queueRunning || plan.chapters.length >= MAX_PLAN_CHAPTERS}
								onClick={() => addChapter()}
							>
								<Plus size={13} aria-hidden /> 添加章节
							</Button>
							<label className="flex min-w-[250px] flex-1 items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
								<Checkbox className="mt-0.5" checked={planTransfer} onCheckedChange={(value) => setPlanTransfer(value === true)} />
								<span>我确认将已核定史料片段发送到百炼，基于上一章的钩子、情节与史料生成下一章设定</span>
							</label>
							<Button
								size="sm"
								disabled={planning || story.busy || story.queueRunning || plan.chapters.length >= MAX_PLAN_CHAPTERS || !planTransfer}
								onClick={() => void generateNextChapterPlan()}
							>
								{planning ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : <Wand2 size={13} aria-hidden />}
								{planning ? "生成中…" : "AI 续设下一章"}
							</Button>
							{story.dirty && (
								<Button
									size="sm"
									disabled={story.busy || story.hasRunningChapter || story.queueRunning || threadIssues(plan.threads ?? [], plan.chapters).length > 0}
									onClick={() => void story.savePlan()}
								>
									<Save size={13} aria-hidden /> 保存章节目录
								</Button>
							)}
						</div>
						{story.dirty && (
							<span className="text-[11px] leading-relaxed text-warning">
								有未保存的目录修改；保存后已接受的正文与故事状态按章节保留，方案级确认需在本页重做一次。
							</span>
						)}
						{planError && (
							<Alert variant="destructive">
								<AlertDescription>{planError}</AlertDescription>
							</Alert>
						)}
					</div>
				</div>
			)}

			{view === "reading" && activeChapter && (
				<div
					className={cn(
						"grid min-h-0 flex-1 gap-[22px]",
						focused
							? "grid-cols-1 justify-items-center"
							: "min-[1020px]:grid-cols-[170px_minmax(0,1fr)] min-[1200px]:grid-cols-[170px_minmax(0,1fr)_224px]",
					)}
				>
					{/* 正文视图各栏独立滚动：移动目录不滚动正文，正文滚动不影响目录；窄屏回退为折叠章节条。 */}
					{!focused && (
						<aside className="hidden min-h-0 flex-col min-[1020px]:flex" aria-label="正文章节目录">
							<p className="px-2 pb-1.5 text-[10.5px] font-semibold tracking-[0.14em] text-muted-foreground">
								正文目录 · {plan.chapters.length} 章
							</p>
							<nav aria-label="正文章节目录" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pr-1">
								{plan.chapters.map((chapter, index) => (
									<ChapterJump
										key={chapter.id}
										chapter={chapter}
										index={index}
										layout="rail"
										active={activeId === chapter.id}
										status={drafts.get(chapter.id)?.status}
										onSelect={() => selectChapter(chapter.id)}
									/>
								))}
							</nav>
							<p className="mt-2 px-2 text-[10.5px] leading-relaxed text-muted-foreground/80">
								绿点：已接受
								<br />
								黄点：待审阅 / 生成中
							</p>
						</aside>
					)}
					<div
						ref={contentTop}
						className={cn(
							"flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain pr-1",
							focused && "mx-auto w-full max-w-[720px]",
						)}
					>
						{!focused && (
							<Collapsible
								open={tocOpen}
								onOpenChange={setTocOpen}
								className="sticky top-0 z-10 flex flex-col gap-1.5 border-b border-border bg-background/95 px-1 pb-1.5 backdrop-blur min-[1020px]:hidden"
							>
								<CollapsibleTrigger asChild>
									<button
										type="button"
										aria-expanded={tocOpen}
										className="flex w-fit items-center gap-1.5 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
									>
										<ChevronDown className={cn("size-3.5 transition-transform", tocOpen && "rotate-180")} aria-hidden />
										正文目录 · 共 {plan.chapters.length} 章 · 当前第 {plan.chapters.findIndex((item) => item.id === activeId) + 1} 章
										<span className="max-w-[12rem] truncate font-medium text-foreground">{activeChapter.title || "未命名章节"}</span>
									</button>
								</CollapsibleTrigger>
								<CollapsibleContent>
									<div className="flex flex-wrap items-center gap-1.5">
										{plan.chapters.map((chapter, index) => (
											<ChapterJump
												key={chapter.id}
												chapter={chapter}
												index={index}
												layout="chips"
												active={activeId === chapter.id}
												status={drafts.get(chapter.id)?.status}
												onSelect={() => selectChapter(chapter.id)}
											/>
										))}
									</div>
								</CollapsibleContent>
							</Collapsible>
						)}
						<ReadingPane chapter={activeChapter} size={readingSize} />
						{drafts.get(activeChapter.id)?.status === "accepted" && (
							<div className="mx-auto flex w-full max-w-[680px] justify-center pb-4 pt-1">
								{chapters.indexOf(activeChapter) < chapters.length - 1 ? (
									<Button
										className="h-9 px-4 text-[13px]"
										onClick={() => selectChapter(chapters[chapters.indexOf(activeChapter) + 1].id)}
									>
										进入下一章 <ArrowRight size={14} aria-hidden />
									</Button>
								) : (
									<Link
										className="text-sm font-medium text-primary underline underline-offset-2"
										href={`/projects/${projectId}/setup/outline`}
									>
										继续规划章节 →
									</Link>
								)}
							</div>
						)}
					</div>
					{!focused && (
						<aside className="hidden min-h-0 flex-col overflow-y-auto overscroll-contain min-[1200px]:flex" aria-label="创作助手">
							<section className="sticky top-0 flex flex-col gap-[11px] rounded-lg border border-border bg-card p-3.5 shadow-xs">
								<h2 className="flex items-center gap-1.5 font-serif text-base font-semibold text-foreground">
									<Sparkles size={15} className="text-primary" aria-hidden />
									创作助手
								</h2>
								<div className="flex flex-col gap-1">
									<strong className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground">本章目标</strong>
									<p className="text-[11.5px] leading-[1.65] text-muted-foreground">{activeChapter.synopsis || "尚未填写本章梗概。"}</p>
								</div>
								<span className="h-px w-full bg-border" aria-hidden />
								<div className="flex flex-col gap-1">
									<strong className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground">视角与时间</strong>
									<p className="text-[11.5px] leading-[1.65] text-foreground">
										{[activeChapter.pov, activeChapter.time].filter(Boolean).join(" · ") || "尚未指定"}
									</p>
								</div>
								<span className="h-px w-full bg-border" aria-hidden />
								<div className="flex flex-col gap-1">
									<strong className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground">史料来源</strong>
									{activeChapter.historyEvidence.length ? (
										<div className="flex flex-wrap gap-1">
											{activeChapter.historyEvidence.map((id) => (
												<span
													key={id}
													className="inline-flex items-center rounded-full bg-surface px-2 py-0.5 text-[10.5px] text-muted-foreground ring-1 ring-border ring-inset"
												>
													{data.evidence.find((entry) => entry.evidenceId === id)?.title ?? id}
												</span>
											))}
										</div>
									) : (
										<p className="text-[11.5px] leading-[1.65] text-muted-foreground">无直接史料引用</p>
									)}
								</div>
								<span className="h-px w-full bg-border" aria-hidden />
								<div className="flex flex-col gap-1">
									<strong className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground">伏笔与承接</strong>
									{activeThreadTasks.length ? (
										activeThreadTasks.map((task) => (
											<p key={task.id} className="text-[11.5px] leading-[1.65] text-foreground">
												{threadPhaseNames[task.phase]} · {task.title}
											</p>
										))
									) : (
										!activeChapter.endingHook && <p className="text-[11.5px] leading-[1.65] text-muted-foreground">本章暂无伏笔任务</p>
									)}
									{activeChapter.endingHook && (
										<p className="mt-0.5 text-[11.5px] leading-[1.65] text-muted-foreground">{activeChapter.endingHook}</p>
									)}
								</div>
								<span className="h-px w-full bg-border" aria-hidden />
								<div className="flex flex-col gap-1.5">
									<Link
										href={`/projects/${projectId}/setup/people`}
										className="text-[11.5px] font-medium text-primary underline-offset-2 hover:underline"
									>
										人物与关系
									</Link>
									<Link
										href={`/projects/${projectId}/setup/outline`}
										className="text-[11.5px] font-medium text-primary underline-offset-2 hover:underline"
									>
										调整章节规划
									</Link>
								</div>
							</section>
						</aside>
					)}
				</div>
			)}

			{view === "reading" && !activeChapter && (
				<p className="text-[13px] leading-relaxed text-muted-foreground">目录里还没有章节；切回「目录」添加或生成大纲。</p>
			)}

			{story.message && (
				<p role="status" className="mx-auto w-full max-w-[980px] text-[11px] leading-relaxed text-muted-foreground">{story.message}</p>
			)}
			{story.error && (
				<Alert variant="destructive" className="mx-auto w-full max-w-[980px]">
					<AlertDescription>{story.error}</AlertDescription>
				</Alert>
			)}
		</div>
	);
}

function useChapterBackup(chapterId: string, summary?: ChapterDraft, enabled = true) {
	const story = useStory();
	const readBackup = story.readChapterBackup;
	const [backup, setBackup] = useState<ChapterBackup | null>(null);
	const [loading, setLoading] = useState(false);
	const [restoring, setRestoring] = useState(false);
	const [confirmed, setConfirmed] = useState(false);
	const [error, setError] = useState("");
	const count = summary?.backupCount ?? 0;

	useEffect(() => {
		if (!enabled || !count) return;
		let active = true;
		setLoading(true);
		setError("");
		readBackup(chapterId)
			.then((result) => {
				if (active) setBackup(result);
			})
			.catch((cause) => {
				if (active) setError(cause instanceof Error ? cause.message : "无法读取归档正文。");
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [chapterId, enabled, count, readBackup]);

	const busy = story.busy || story.queueRunning || story.planQueue.running || story.hasRunningChapter || story.busyChapter !== null;

	async function restore() {
		setRestoring(true);
		setError("");
		const result = await story.restoreChapter(chapterId);
		setRestoring(false);
		if (!result.ok) {
			setError(result.error);
			return false;
		}
		setConfirmed(false);
		setBackup(null);
		return true;
	}

	return { backup, loading, restoring, confirmed, setConfirmed, error, setError, count, busy, restore };
}

type BackupState = ReturnType<typeof useChapterBackup>;

function BackupBody({ state, onClose }: { state: BackupState; onClose: () => void }) {
	const { backup, loading, restoring, confirmed, setConfirmed, error, busy, restore } = state;
	if (loading) return <Skeleton className="h-24" />;
	if (!backup) {
		return error ? (
			<p role="alert" className="text-[11px] text-destructive">{error}</p>
		) : (
			<p className="text-[11px] text-muted-foreground">读取不到归档正文，请刷新后重试。</p>
		);
	}
	return (
		<div className="flex flex-col gap-2">
			<p className="text-[11px] leading-relaxed text-muted-foreground">
				归档原因：{backup.reason || "正文被覆盖"} · 归档时本章状态为 {statusLabel[backup.status]?.text ?? backup.status}
			</p>
			<div
				className="max-h-[140px] overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-surface p-2.5 px-3 font-serif text-[13px] leading-[1.8]"
				aria-label="上一版正文"
			>
				{backup.content}
			</div>
			<label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
				<Checkbox className="mt-0.5" checked={confirmed} onCheckedChange={(value) => setConfirmed(value === true)} />
				<span>我确认用这一版覆盖本章当前正文；当前正文会先归档，本章及其后章节转为待复核，需要重新接受。</span>
			</label>
			{error && <p role="alert" className="text-[11px] text-destructive">{error}</p>}
			<Button
				variant="outline"
				size="sm"
				className="self-start"
				disabled={!confirmed || restoring || busy}
				onClick={() => void restore().then((ok) => { if (ok) onClose(); })}
			>
				<RotateCcw size={13} aria-hidden /> {restoring ? "恢复中…" : "恢复为当前正文"}
			</Button>
		</div>
	);
}

// REQ-060：正文重新生成覆盖前把旧文归档，这里只展示最近一版并可恢复；
// 恢复动作同样先把当前正文归档，因此任何一次点击都不会静默丢字。
function DraftBackup({ chapterId, summary }: { chapterId: string; summary?: ChapterDraft }) {
	const [open, setOpen] = useState(false);
	const backup = useChapterBackup(chapterId, summary, open);
	if (!backup.count) return null;
	return (
		<div className="flex flex-col gap-2 rounded-lg border border-border bg-[color-mix(in_oklab,var(--muted)_46%,var(--surface))] p-1.5 px-2 text-[11px]">
			<div className="flex flex-wrap items-center gap-2">
				<Button variant="ghost" size="xs" className="text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
					<History size={13} aria-hidden /> {open ? "收起上一版正文" : `查看上一版正文（已归档 ${backup.count} 次）`}
				</Button>
				<span className="text-[11px] text-muted-foreground">
					最近归档 {backup.backup ? new Date(backup.backup.archivedAt).toLocaleString("zh-CN") : (summary?.backupAt ? new Date(summary.backupAt).toLocaleString("zh-CN") : "")} ·{" "}
					{(summary?.backupChars ?? backup.backup?.content.length ?? 0).toLocaleString()} 字符
				</span>
			</div>
			{open && (
				<div className="rounded-lg border border-border bg-[color-mix(in_oklab,var(--muted)_42%,var(--surface))] p-2.5">
					<BackupBody state={backup} onClose={() => setOpen(false)} />
				</div>
			)}
		</div>
	);
}

const stateBuckets = [
	{ key: "locations", label: "人物所在" },
	{ key: "relations", label: "关系口径" },
	{ key: "knowledge", label: "已知与未知" },
	{ key: "threads", label: "未收束伏笔" },
] as const;

function InterruptCard({ draft, compact = false }: { draft: ChapterDraft; compact?: boolean }) {
	const story = useStory();
	const [confirmed, setConfirmed] = useState(false);
	const blocked =
		story.busy ||
		story.queueRunning ||
		story.busyChapter !== null ||
		story.hasRunningChapter ||
		story.dirty ||
		!story.approvalMatches ||
		!confirmed;
	const errorText =
		draft.errorMessage && draft.errorMessage !== "HTTP undefined"
			? draft.errorMessage
			: "请求可能已产生用量，请先核对百炼请求记录与费用。";

	function retry() {
		if (blocked) return;
		void story.runChapter(draft.chapterId, { retry: true, retryConfirmed: true });
	}

	return (
		<div
			className={cn(
				"flex flex-col gap-2.5 rounded-lg bg-destructive/10 ring-1 ring-destructive/20",
				compact ? "p-3" : "p-3.5 px-4",
			)}
		>
			<div className="flex items-center gap-2 text-[12.5px] font-semibold text-destructive">
				<AlertTriangle size={15} className="shrink-0" aria-hidden />
				<span>第 {draft.attemptCount} 次尝试已中断或未完整返回，保留 {draft.content.length.toLocaleString()} 字符。</span>
			</div>
			<p className="text-[11.5px] leading-[1.7] text-foreground/90">
				{errorText}{" "}
				{draft.content ? "继续时不会清空正文，会从已保存末尾续写。" : "旧请求没有保存正文，确认后将重新请求本章。"}
				{!story.tokenPlan && `此前预留费用上限 ¥${draft.reservedCostCny.toFixed(3)}。`}
			</p>
			<label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
				<Checkbox className="mt-0.5" checked={confirmed} onCheckedChange={(value) => setConfirmed(value === true)} />
				<span>我已核对历史请求与用量，确认继续生成（另一次请求）</span>
			</label>
			<div className="flex flex-wrap items-center gap-2">
				<Button size="sm" disabled={blocked} onClick={retry}>
					{draft.content ? <RotateCcw size={13} aria-hidden /> : <RefreshCw size={13} aria-hidden />}{" "}
					{draft.content ? "从已保存处继续生成" : "重新请求本章"}
				</Button>
			</div>
		</div>
	);
}

function ChapterAcceptance({ draft, disabled = false }: { draft: ChapterDraft; disabled?: boolean }) {
	const story = useStory();
	const [form, setForm] = useState<{ inputHash: string; suggested: boolean; summary: string; locations: string; relations: string; knowledge: string; threads: string; completed: string[] } | null>(null);
	const [error, setError] = useState("");
	const busy = story.busy || story.queueRunning;
	const tasks = threadTasks(story.data?.plan?.threads ?? [], draft.chapterId);
	const action = draft.status === "draft" ? "接受本章" : draft.needsReview ? "复核并接受本章" : "编辑故事状态";
	function openForm(open: boolean) {
		if (busy) return;
		if (!open) { setForm(null); return; }
		const chapter = story.data?.plan?.chapters.find((item) => item.id === draft.chapterId);
		const { initial, suggested, confirmed } = prefillChapterState(draft, chapter, story.data?.storyStates ?? []);
		setError("");
		setForm({
			inputHash: draft.inputHash,
			suggested,
			summary: initial.summary,
			locations: initial.locations.join("\n"),
			relations: initial.relations.join("\n"),
			knowledge: initial.knowledge.join("\n"),
			threads: initial.threads.filter((line) => !isThreadMarker(line)).join("\n"),
			completed: tasks.filter((task) => confirmed?.threads.includes(threadMarker(task.id, task.phase))).map((task) => task.id),
		});
	}
	async function confirm() {
		if (!form || busy) return;
		const lines = (value: string) => value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
		const result = await story.acceptChapter(draft.chapterId, {
			expectedInputHash: form.inputHash,
			completedThreads: form.completed,
			storyState: { summary: form.summary, locations: lines(form.locations), relations: lines(form.relations), knowledge: lines(form.knowledge), threads: lines(form.threads) },
		});
		if (result.ok) setForm(null);
		else setError(result.error);
	}

	return (
		<Dialog open={form !== null} onOpenChange={openForm}>
			<DialogTrigger asChild>
				<Button size="sm" variant={draft.status === "draft" ? "default" : "outline"} disabled={busy || disabled}>
					{draft.status === "draft" ? <Check size={13} aria-hidden /> : <CheckCircle2 size={13} aria-hidden />} {action}
				</Button>
			</DialogTrigger>
			<DialogContent className="max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden bg-surface p-0 sm:max-w-[580px]">
				<DialogHeader className="gap-1 px-[18px] pb-2.5 pr-10 pt-4 text-left">
					<DialogTitle className="font-serif text-[17px] font-semibold leading-tight">确认本章故事状态</DialogTitle>
					<DialogDescription className="text-[11.5px] leading-relaxed">
						{form?.suggested ? "部分内容根据正文和章纲预填，请核对。" : "已载入本章故事状态。"}
						可直接确认或修改后确认，后续章节将沿用这些内容。
					</DialogDescription>
				</DialogHeader>
				{form && (
					<form className="flex min-h-0 flex-col" onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
						<div className="flex flex-col gap-3 overflow-y-auto px-[18px] pb-3.5 pt-1">
							<label htmlFor="chapter-state-summary" className="flex flex-col gap-1.5">
								<span className="text-xs font-semibold text-foreground">本章摘要</span>
								<Textarea
									id="chapter-state-summary"
									required
									rows={3}
									className="min-h-[84px] resize-y bg-surface text-[12.5px] leading-[1.65]"
									maxLength={4000}
									value={form.summary}
									onChange={(event) => setForm({ ...form, summary: event.target.value })}
								/>
							</label>
							<p className="text-[11px] text-muted-foreground">以下各项每行一条，可留空。</p>
							<div className="grid gap-2.5 sm:grid-cols-2">
								{stateBuckets.map(({ key, label }) => (
									<label htmlFor={`chapter-state-${key}`} className="flex flex-col gap-1.5" key={key}>
										<span className="text-xs font-semibold text-foreground">{label}</span>
										<Textarea
											id={`chapter-state-${key}`}
											rows={3}
											placeholder="暂无明确线索"
											className="min-h-[62px] resize-y bg-surface text-[12.5px] leading-[1.65]"
											value={form[key]}
											onChange={(event) => setForm({ ...form, [key]: event.target.value })}
										/>
									</label>
								))}
							</div>
							{tasks.length > 0 && (
								<fieldset className="flex flex-col gap-1.5">
									<legend className="text-xs font-semibold text-foreground">正文已落实的伏笔</legend>
									{tasks.map((task) => (
										<label key={task.id} className="flex items-center gap-2 text-xs text-muted-foreground">
											<Checkbox
												checked={form.completed.includes(task.id)}
												onCheckedChange={(checked) =>
													setForm({ ...form, completed: checked ? [...form.completed, task.id] : form.completed.filter((id) => id !== task.id) })
												}
											/>
											<span>{threadPhaseNames[task.phase]} · {task.title}</span>
										</label>
									))}
								</fieldset>
							)}
							{error && <p role="alert" className="text-[11px] text-destructive">{error}</p>}
						</div>
						<DialogFooter className="mx-0 mb-0 mt-0 flex flex-row flex-wrap justify-end gap-2 rounded-none border-border bg-[color-mix(in_oklab,var(--card)_60%,var(--surface))] px-[18px] pb-4 pt-3">
							<Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => openForm(false)}>取消</Button>
							<Button type="submit" size="sm" disabled={busy || !form.summary.trim()}>
								<Check size={13} aria-hidden /> 确认并接受本章
							</Button>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}

function StateEntry({ entry }: { entry: StoryStateEntry }) {
	return (
		<div className="flex flex-col gap-1 border-t border-dashed border-border pt-2 first:border-t-0 first:pt-0">
			<div className="flex flex-wrap items-center gap-1.5">
				<strong className="text-xs font-semibold text-foreground">{entry.chapterTitle || "未命名章节"}</strong>
				<Badge variant={entry.status === "confirmed" ? "success" : "warning"} className="h-4 px-1.5 text-[10px]">
					{entry.status === "confirmed" ? "已确认" : "已失效"}
				</Badge>
				<span className="font-mono text-[10px] text-muted-foreground/80">
					输入版本 {entry.draftInputHash ? `${entry.draftInputHash.slice(0, 12)}…` : "未记录"} · 写作规格 v{entry.specVersion ?? "?"} ·{" "}
					{entry.confirmedAt.slice(0, 19).replace("T", " ")}
				</span>
			</div>
			{entry.staleReason && <p className="text-[11px] leading-relaxed text-warning">{entry.staleReason}</p>}
			{entry.summary && <p className="text-[11px] leading-relaxed text-muted-foreground">本章摘要：{entry.summary}</p>}
			{stateBuckets.map((bucket) => {
				const items = bucket.key === "threads" ? entry.threads.filter((line) => !isThreadMarker(line)) : entry[bucket.key];
				if (!items.length) return null;
				return (
					<p className="text-[11px] leading-relaxed text-muted-foreground" key={bucket.key}>
						<span className="text-foreground">{bucket.label}：</span>
						{items.join("；")}
					</p>
				);
			})}
		</div>
	);
}

// REQ-028/029：请求前文时说明实际使用了哪些版本；已失效的状态原样列出但不带入新请求。
function StoryStateCard({ chapterId, chapterNumber }: { chapterId: string; chapterNumber: number }) {
	const story = useStory();
	const states = story.data?.storyStates ?? [];
	const order = story.plan?.chapters.map((item) => item.id) ?? [];
	const self = order.indexOf(chapterId);
	const own = states.find((item) => item.chapterId === chapterId);
	const carried = states.filter((item) => {
		const at = order.indexOf(item.chapterId);
		return at >= 0 && self >= 0 && at < self;
	});
	if (!own && !carried.length) return null;
	const chapterTitle = story.plan?.chapters.find((item) => item.id === chapterId)?.title ?? "";
	const confirmedCarried = carried.filter((item) => item.status === "confirmed");
	return (
		<section className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3.5 py-3 shadow-xs" aria-label="已确认故事状态">
			<div className="flex flex-wrap items-center gap-2">
				<h4 className="text-xs font-semibold text-foreground">已确认故事状态</h4>
				<span className="text-[11px] text-muted-foreground">
					第 {chapterNumber} 章{chapterTitle ? ` ${chapterTitle}` : ""}
				</span>
				{own && (
					<Badge variant={own.status === "confirmed" ? "success" : "warning"}>
						{own.status === "confirmed" ? "已确认" : "已失效"}
					</Badge>
				)}
				{own && (
					<span className="ml-auto font-mono text-[10px] text-muted-foreground/80">
						输入版本 {own.draftInputHash ? `${own.draftInputHash.slice(0, 12)}…` : "未记录"} · 写作规格 v{own.specVersion ?? "?"} ·{" "}
						{own.confirmedAt.slice(0, 19).replace("T", " ")}
					</span>
				)}
			</div>
			<p className="text-[11px] leading-relaxed text-muted-foreground">
				生成下一章时只带入下列「已确认」条目及其版本；前文改写后其状态转为已失效，保留原文供对照，不会静默混入新请求。
			</p>
			{carried.length > 0 && (
				<details className="group rounded-lg border border-border bg-surface px-2.5">
					<summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 text-[11px] text-muted-foreground [&::-webkit-details-marker]:hidden">
						<ChevronRight className="size-3 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
						带入本章请求的前文状态 · {confirmedCarried.length} 条已确认
						{carried.length - confirmedCarried.length > 0 ? ` · ${carried.length - confirmedCarried.length} 条已失效` : ""}
					</summary>
					<div className="flex flex-col gap-2 border-t border-dashed border-border py-2 text-[11px]">
						{carried.map((item) => (
							<StateEntry entry={item} key={item.chapterId} />
						))}
					</div>
				</details>
			)}
			{own ? (
				<div className="flex flex-col gap-1 border-t border-border pt-2.5 text-[11.5px] leading-[1.7] text-muted-foreground">
					{own.staleReason && <p className="text-warning">{own.staleReason}</p>}
					{own.summary && (
						<p>
							<span className="font-semibold text-foreground">本章摘要</span> {own.summary}
						</p>
					)}
					{stateBuckets.map((bucket) => {
						const items = bucket.key === "threads" ? own.threads.filter((line) => !isThreadMarker(line)) : own[bucket.key];
						if (!items.length) return null;
						return (
							<p key={bucket.key}>
								<span className="font-semibold text-foreground">{bucket.label}</span> {items.join("；")}
							</p>
						);
					})}
				</div>
			) : (
				<p className="text-[11px] leading-relaxed text-muted-foreground">本章尚未接受，还没有固化故事状态。</p>
			)}
		</section>
	);
}

/** 正文视图的章节跳转按钮：左侧目录竖排（rail），窄屏横向折行（chips）。 */
function ChapterJump({
	chapter,
	index,
	active,
	status,
	layout,
	onSelect,
}: {
	chapter: Chapter;
	index: number;
	active: boolean;
	status?: ChapterDraft["status"];
	layout: "rail" | "chips";
	onSelect: () => void;
}) {
	const dot = status === "accepted" ? "bg-success" : status ? "bg-warning" : null;
	return (
		<button
			type="button"
			onClick={onSelect}
			aria-current={active}
			className={cn(
				"shrink-0 transition-colors",
				layout === "rail"
					? "flex h-[30px] w-full items-center gap-[7px] rounded-[7px] border px-2 text-left text-xs"
					: "inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-2.5 text-[11.5px]",
				active
					? "border-primary/25 bg-primary/10 font-semibold text-primary"
					: "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
				layout === "chips" && !active && "border-border bg-surface",
			)}
		>
			<span className="font-mono text-[10px] opacity-70">{String(index + 1).padStart(2, "0")}</span>
			<span className={cn("truncate", layout === "rail" ? "min-w-0 flex-1" : "max-w-[9rem]")}>
				{chapter.title || "未命名章节"}
			</span>
			{dot && <span className={cn("size-1.5 shrink-0 rounded-full", dot)} />}
		</button>
	);
}

function useRegenerate(draft: ChapterDraft, dirty = false) {
	const story = useStory();
	const [confirming, setConfirming] = useState(false);
	const [error, setError] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const chapters = story.plan?.chapters ?? [];
	const index = chapters.findIndex((chapter) => chapter.id === draft.chapterId);
	const accepted = new Set(story.data?.chapters
		.filter((item) => item.status === "accepted" && item.needsReview !== 1)
		.map((item) => item.chapterId));
	const previous = chapters.slice(0, index).find((item) => !accepted.has(item.id));

	function blockedReason() {
		if (dirty) return "请先保存本章修改。";
		if (story.dirty) return "请先保存章节目录。";
		if (story.data?.proposalIssue || story.evidenceIssues.length) return "请先核对章节规划和引用史料。";
		if (!story.approvalMatches) return "请先确认写作方案与资料外发。";
		if (previous) return "请先复核并接受《" + previous.title + "》。";
		if (story.busy || story.hasRunningChapter || story.busyChapter !== null || story.queueRunning || story.planQueue.running)
			return "请等待当前任务完成。";
		return "";
	}
	const reason = blockedReason();

	async function regenerate() {
		if (reason || submitting) return;
		setSubmitting(true);
		setError("");
		try {
			const result = await story.runChapter(draft.chapterId, { regenerate: true, regenerateConfirmed: true });
			if (!result.ok) setError(result.error);
			else setConfirming(false);
		} finally {
			setSubmitting(false);
		}
	}

	return { index, reason, confirming, setConfirming, error, setError, submitting, regenerate };
}

function RegenerateBody({ draft }: { draft: ChapterDraft }) {
	const { index, reason, confirming, setConfirming, error, setError, submitting, regenerate } = useRegenerate(draft);
	const [backupOpen, setBackupOpen] = useState(false);
	const backup = useChapterBackup(draft.chapterId, draft, backupOpen);

	return (
		<div className="flex flex-col gap-2">
			{confirming && (
				<div className="flex flex-col gap-2 rounded-[10px] border border-border bg-muted p-2.5 px-3 text-xs leading-relaxed">
					<p>将按当前章纲从头重写第 {index + 1} 章，消耗百炼额度。旧正文会先归档，可恢复。新稿需重新接受，后续已写章节将标为待复核。</p>
					<div className="flex flex-wrap items-center gap-2">
						<Button size="sm" disabled={Boolean(reason) || submitting} onClick={() => void regenerate()}>
							{submitting ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />}{" "}
							{submitting ? "正在提交…" : "确认重新生成"}
						</Button>
						<Button size="sm" variant="outline" disabled={submitting} onClick={() => setConfirming(false)}>取消</Button>
					</div>
					{error && <p role="alert" className="text-[11px] text-destructive">{error}</p>}
				</div>
			)}
			{backupOpen && backup.count > 0 && (
				<div className="flex flex-col gap-2 rounded-[10px] border border-border bg-[color-mix(in_oklab,var(--muted)_42%,var(--surface))] p-2.5 text-[11px]">
					<BackupBody state={backup} onClose={() => setBackupOpen(false)} />
				</div>
			)}
			<div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
				<Button
					size="sm"
					variant="outline"
					disabled={Boolean(reason) || submitting}
					aria-expanded={confirming}
					onClick={() => {
						setError("");
						setConfirming(!confirming);
					}}
				>
					<RefreshCw size={13} aria-hidden /> 重新生成本章正文
				</Button>
				{backup.count > 0 && (
					<Button
						size="sm"
						variant="ghost"
						className="text-muted-foreground"
						aria-expanded={backupOpen}
						onClick={() => setBackupOpen(!backupOpen)}
					>
						<History size={13} aria-hidden /> {backupOpen ? "收起上一版正文" : `查看上一版正文（已归档 ${backup.count} 次）`}
					</Button>
				)}
				<span className="min-w-[170px] flex-1 text-[11px] leading-relaxed text-muted-foreground">
					{reason && !submitting ? reason : "重新生成会先归档当前正文，可随时恢复。"}
				</span>
			</div>
		</div>
	);
}

function ReadingPane({
	chapter,
	size,
}: {
	chapter: Chapter;
	size: ReadingSize;
}) {
	const story = useStory();
	const { data } = story;
	const draft = data?.chapters.find((item) => item.chapterId === chapter.id) ?? null;
	const index = data ? story.plan?.chapters.findIndex((item) => item.id === chapter.id) ?? 0 : 0;
	const confirmed = data?.storyStates?.find((item) => item.chapterId === chapter.id) ?? null;
	const [revising, setRevising] = useState(false);

	// 改写入口只在已接受时打开；保存后本章已是草稿，交回 DraftEditor 的正常流程。
	useEffect(() => {
		setRevising(false);
	}, [chapter.id, draft?.status]);

	const chapterNumber = index + 1;
	const fontSize = READING_SIZES[size];

	if (!draft?.content) {
		const canGenerate =
			story.approvalMatches &&
			!story.busy &&
			!story.dirty &&
			!story.hasRunningChapter &&
			!story.queueRunning &&
			!story.planQueue.running &&
			!data?.proposalIssue &&
			!story.evidenceIssues.length &&
			!story.busyChapter;
		return (
			<article className="mx-auto flex w-full max-w-[680px] flex-col gap-4">
				<header className="flex flex-col items-center gap-1.5 border-b border-border pb-4 text-center">
					<span className="font-mono text-[11px] tracking-[0.24em] text-muted-foreground">
						CHAPTER {String(chapterNumber).padStart(2, "0")}
					</span>
					<h1 className="font-serif text-[26px] font-semibold leading-tight tracking-[0.01em] text-foreground">
						{chapter.title || "未命名章节"}
					</h1>
				</header>
				<div className="flex flex-col items-center gap-3 rounded-lg border border-border bg-card px-6 py-9 text-center shadow-xs">
					<p className="max-w-[440px] text-[12.5px] leading-relaxed text-muted-foreground">{chapter.synopsis || "本章还没有梗概。"}</p>
					{draft?.status === "failed-or-unknown" && (
						<div className="w-full text-left">
							<InterruptCard draft={draft} />
						</div>
					)}
					{draft?.status === "generating" && (
						<div className="w-full text-left">
							<GenerationProgress characters={draft.content.length} updatedAt={draft.updatedAt} />
						</div>
					)}
					{!draft && (
						<Button
							size="sm"
							disabled={!canGenerate || story.busyChapter !== null}
							onClick={() => void story.runChapter(chapter.id)}
						>
							<Sparkles size={13} aria-hidden /> {story.busyChapter === chapter.id ? "生成中…" : "生成本章正文"}
						</Button>
					)}
					{draft && (
						<div className="w-full text-left">
							<DraftBackup key={chapter.id} chapterId={chapter.id} summary={draft} />
						</div>
					)}
					<p className="text-[11px] leading-relaxed text-muted-foreground">
						{draft?.status === "generating"
							? "正在生成正文…"
							: draft
								? "请在目录中核对生成状态。"
								: !story.approvalMatches
									? "请先在上方确认写作方案。"
									: "生成后可在这里编辑并接受本章。"}
					</p>
				</div>
			</article>
		);
	}

	const status = statusLabel[draft.status] ?? { text: draft.status, variant: "secondary" as const };
	const metaText =
		draft.status === "accepted"
			? `更新于 ${new Date(draft.updatedAt).toLocaleString("zh-CN")}`
			: draft.status === "generating"
				? `已保存 ${draft.content.length.toLocaleString()} 字符`
				: draft.status === "draft"
					? `${draft.content.replace(/\s/g, "").length.toLocaleString()} 字`
					: `保留 ${draft.content.length.toLocaleString()} 字符`;
	const isReview = draft.status === "draft" || revising;
	const isAccepted = draft.status === "accepted" && !revising;
	const isGenerating = draft.status === "generating";
	const isFailed = draft.status === "failed-or-unknown";

	return (
		<article className="mx-auto flex w-full max-w-[680px] flex-col gap-4">
			<header className="flex flex-col items-center gap-1.5 border-b border-border pb-4 text-center">
				<p className="font-mono text-[11px] tracking-[0.24em] text-muted-foreground">
					CHAPTER {String(chapterNumber).padStart(2, "0")}
				</p>
				<h1 className="font-serif text-[26px] font-semibold leading-tight tracking-[0.01em] text-foreground">
					{chapter.title || "未命名章节"}
				</h1>
				<div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
					<span>视点 {chapter.pov || "待定"}</span>
					<span aria-hidden className="h-[10px] w-px bg-border" />
					<Badge variant={status.variant}>
						{isGenerating && <span className="size-1.5 animate-pulse rounded-full bg-current" aria-hidden />}
						{status.text}
					</Badge>
					{draft.autoContinuations > 0 && (
						<Badge variant="secondary">自动续写 {draft.autoContinuations}/{data?.autoContinuationLimit ?? 0} 次</Badge>
					)}
					{draft.needsReview === 1 && <Badge variant="warning">前文变更待复核</Badge>}
					{metaText && (
						<>
							<span aria-hidden className="h-[10px] w-px bg-border" />
							<span className="font-mono text-[10.5px]">{metaText}</span>
						</>
					)}
				</div>
			</header>

			{draft.needsReview === 1 && (
				<div className="flex items-start gap-2 rounded-lg bg-[color-mix(in_oklab,var(--warning)_12%,var(--surface))] px-3 py-2.5 text-[11.5px] leading-[1.65] text-[color-mix(in_oklab,var(--warning)_75%,var(--foreground))] ring-1 ring-warning/20">
					<AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
					<span>
						{draft.reviewReason ?? "前文已变更，本章需要复核。"}
						{confirmed?.bodyTail ? ` 已接受版本的结尾仍保留：……${confirmed.bodyTail.slice(-120)}` : ""}
					</span>
				</div>
			)}

			{isAccepted && (
				<div className="flex flex-col gap-4">
					<div className="flex flex-wrap items-center gap-2">
						<Button
							variant="outline"
							size="sm"
							disabled={story.busy || story.hasRunningChapter || story.queueRunning}
							onClick={() => setRevising(true)}
						>
							<PencilLine size={13} aria-hidden /> 改写已接受正文
						</Button>
						<ChapterAcceptance key={chapter.id} draft={draft} />
						<p className="min-w-[170px] flex-1 text-[11px] leading-relaxed text-muted-foreground">
							改写后本章退回待审阅，其后章节标为待复核；已写文本不会被自动重写或删除。
						</p>
					</div>
					<ChapterNarration
						key={chapter.id}
						text={draft.content}
						chapterId={chapter.id}
						chapterTitle={chapter.title}
						chapterNumber={chapterNumber}
					/>
					<StoryStateCard chapterId={chapter.id} chapterNumber={chapterNumber} />
					<Prose text={draft.content} fontSize={fontSize} label={`${chapter.title} 正文`} />
					{draft.metaJson && <MetaPanel metaJson={draft.metaJson} />}
					<TokenLine draft={draft} />
					<RegenerateBody key={chapter.id + draft.updatedAt} draft={draft} />
				</div>
			)}

			{isGenerating && (
				<div className="flex flex-col gap-3.5">
					{story.queueRunning && (
						<div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-primary/10 px-3 py-2 text-[11.5px] leading-relaxed text-primary ring-1 ring-primary/20">
							<span className="inline-flex items-center gap-1.5 font-semibold">
								<span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden />
								批量队列进行中
							</span>
							<span className="font-mono text-[10px] text-primary/80">
								第 {story.queue.index + 1} / {story.queue.ids.length} 章 · {queuePhaseLabel[story.queue.phase] ?? "处理中"}
							</span>
							<span className="text-primary/80">草稿完整后自动接受并固化故事状态</span>
							<Button variant="ghost" size="xs" className="ml-auto text-primary hover:bg-primary/10" onClick={story.stopQueue}>
								<CircleStop size={12} aria-hidden /> 停止队列
							</Button>
						</div>
					)}
					<GenerationProgress characters={draft.content.length} updatedAt={draft.updatedAt} />
					<StreamingBody text={draft.content} fontSize={fontSize} />
					<p className="text-[11px] leading-relaxed text-muted-foreground">
						生成过程逐字保存，可离开此页稍后回来；完整落库后进入「待人工审阅」。队列会在本章草稿完整后自动接受并固化故事状态，不完整或状态未知时停止队列。
					</p>
				</div>
			)}

			{isReview && (
				<div className="flex flex-col gap-3.5">
					<div className="flex items-start gap-2 rounded-lg bg-primary/5 px-3 py-2.5 text-[11.5px] leading-[1.65] text-[color-mix(in_oklab,var(--primary)_72%,var(--foreground))] ring-1 ring-primary/15">
						<CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden />
						<span>
							草稿已完整生成并落库，尚未接受。可直接在下方修改，或选中片段后点击浮出的铅笔改写；核对无误后「保存修改」并「接受本章」，故事状态将固化供下一章沿用。
						</span>
					</div>
					<DraftEditor key={chapter.id} chapterId={chapter.id} size={size} />
				</div>
			)}

			{isFailed && (
				<div className="flex flex-col gap-3.5">
					<InterruptCard draft={draft} />
					{draft.content && <Prose text={draft.content} fontSize={fontSize} label={`${chapter.title} 正文`} className="opacity-80" />}
					<p className="text-[11px] leading-relaxed text-muted-foreground">
						以上为中断前已落库的正文；继续生成会从末尾续写，不会清空已保存内容。切回「目录与批量操作」也可在章节卡片里处理恢复选项。
					</p>
					<DraftBackup key={chapter.id} chapterId={chapter.id} summary={draft} />
					{draft.metaJson && <MetaPanel metaJson={draft.metaJson} />}
					<TokenLine draft={draft} />
				</div>
			)}
		</article>
	);
}

const META_SECTIONS = [
	{ key: "factBasis", label: "事实依据" },
	{ key: "fictionNotes", label: "虚构说明" },
	{ key: "openQuestions", label: "待核查问题" },
	{ key: "specNotes", label: "写作规格应用说明" },
] as const;

function MetaPanel({ metaJson }: { metaJson: string }) {
	let meta: Record<string, unknown> | null = null;
	try {
		const parsed: unknown = JSON.parse(metaJson);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) meta = parsed as Record<string, unknown>;
	} catch {
		meta = null;
	}
	if (!meta) return null;
	const notes = typeof meta.notes === "string" ? meta.notes.trim() : "";
	const sections = META_SECTIONS.map((section) => ({
		label: section.label,
		items: Array.isArray(meta?.[section.key])
			? (meta[section.key] as unknown[]).map((item) => String(item)).filter(Boolean)
			: [],
	})).filter((section) => section.items.length > 0);
	if (!sections.length && !notes) return null;
	return (
		<details className="group rounded-[10px] border border-border bg-[color-mix(in_oklab,var(--muted)_44%,var(--surface))] px-3">
			<summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-[11.5px] text-muted-foreground [&::-webkit-details-marker]:hidden">
				<FileText className="size-3 shrink-0" aria-hidden />
				<span className="flex-1">本章元信息（衔接与核查约束，不属于正文）</span>
				<ChevronDown className="size-3 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
			</summary>
			<div className="flex flex-col gap-2 border-t border-border py-2.5 text-xs leading-relaxed">
				{sections.map((section) => (
					<div key={section.label}>
						<p className="text-[11.5px] font-semibold text-foreground">{section.label}</p>
						<ul className="mt-0.5 list-disc pl-4 text-muted-foreground">
							{section.items.map((item, itemIndex) => (
								<li key={itemIndex}>{item}</li>
							))}
						</ul>
					</div>
				))}
				{notes && (
					<div>
						<p className="text-[11.5px] font-semibold text-foreground">其他说明</p>
						<p className="whitespace-pre-wrap text-muted-foreground">{notes}</p>
					</div>
				)}
			</div>
		</details>
	);
}

function DraftEditor({ chapterId, size }: { chapterId: string; size: ReadingSize }) {
	const story = useStory();
	const draft = story.data?.chapters.find((item) => item.chapterId === chapterId);
	if (!draft) return null;
	return <DraftEditorBody draft={draft} size={size} />;
}

function DraftEditorBody({ draft, size }: { draft: ChapterDraft; size: ReadingSize }) {
	const story = useStory();
	const chapterId = draft.chapterId;
	const chapter = story.plan?.chapters.find((item) => item.id === chapterId);
	const chapterNumber = story.plan ? story.plan.chapters.findIndex((item) => item.id === chapterId) + 1 : 0;
	const cacheKey = "novel-draft-" + story.data?.planHash + "-" + chapterId;
	const [localEdit, setLocalEdit] = useState<{ base: string; value: string } | null>(() => {
		try {
			const stored = JSON.parse(localStorage.getItem(cacheKey) || "null");
			return stored && typeof stored.value === "string" && stored.base === draft.content ? stored : null;
		} catch {
			return null;
		}
	});
	const [narrationOpen, setNarrationOpen] = useState(false);
	function clearDraft() {
		setLocalEdit(null);
		localStorage.removeItem(cacheKey);
	}
	const value = localEdit?.value ?? draft.content;
	const dirty = value.replace(/\r\n?/g, "\n") !== draft.content.replace(/\r\n?/g, "\n");
	const changedRemotely = dirty && localEdit?.base !== draft.content;
	const regen = useRegenerate(draft, dirty);
	const charCount = value.replace(/\s/g, "").length.toLocaleString();
	const hasBackup = (draft.backupCount ?? 0) > 0;

	return (
		<div className="flex flex-col gap-3">
			<section className="overflow-hidden rounded-lg border border-border bg-surface shadow-xs" aria-label="编辑草稿">
				<div className="border-b border-border bg-[color-mix(in_oklab,var(--card)_68%,var(--surface))] px-3 py-2">
					<div className="flex flex-wrap items-center gap-2">
						<span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-foreground">
							<PencilLine size={13} aria-hidden />
							编辑草稿
						</span>
						<Badge variant="warning">待人工审阅</Badge>
						<div className="ml-auto flex flex-wrap items-center gap-1.5">
							<span className="font-mono text-[10.5px] text-muted-foreground/80">{charCount} 字</span>
							<span className="h-[10px] w-px bg-border" aria-hidden />
							<Button
								type="button"
								variant="ghost"
								size="xs"
								className="text-muted-foreground"
								aria-expanded={narrationOpen}
								onClick={() => setNarrationOpen(!narrationOpen)}
							>
								<Volume2 size={13} aria-hidden /> 朗读草稿
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="xs"
								className="text-muted-foreground"
								aria-expanded={regen.confirming}
								disabled={Boolean(regen.reason) || regen.submitting}
								title={regen.reason || undefined}
								onClick={() => {
									regen.setError("");
									regen.setConfirming(!regen.confirming);
								}}
							>
								<RefreshCw size={13} aria-hidden /> 重新生成
							</Button>
						</div>
					</div>
					{regen.reason && !regen.confirming && (
						<p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">重新生成暂不可用：{regen.reason}</p>
					)}
				</div>
				{regen.confirming && (
					<div className="border-b border-border bg-muted/60 px-3 py-2.5">
						<div className="flex flex-col gap-2 rounded-[10px] border border-border bg-muted p-2.5 px-3 text-xs leading-relaxed">
							<p>将按当前章纲从头重写第 {regen.index + 1} 章，消耗百炼额度。旧正文会先归档，可恢复。新稿需重新接受，后续已写章节将标为待复核。</p>
							<div className="flex flex-wrap items-center gap-2">
								<Button size="sm" disabled={Boolean(regen.reason) || regen.submitting} onClick={() => void regen.regenerate()}>
									{regen.submitting ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />}{" "}
									{regen.submitting ? "正在提交…" : "确认重新生成"}
								</Button>
								<Button size="sm" variant="outline" disabled={regen.submitting} onClick={() => regen.setConfirming(false)}>取消</Button>
							</div>
							{regen.reason && !regen.submitting && <p className="text-[11px] text-muted-foreground">{regen.reason}</p>}
							{regen.error && <p role="alert" className="text-[11px] text-destructive">{regen.error}</p>}
						</div>
					</div>
				)}
				{narrationOpen && (
					<div className="border-b border-border bg-[color-mix(in_oklab,var(--card)_60%,var(--surface))] p-3">
						<ChapterNarration
							text={value}
							chapterId={chapterId}
							chapterTitle={chapter?.title ?? ""}
							chapterNumber={chapterNumber}
						/>
					</div>
				)}
				<ChapterSelectionEditor
					draft={draft}
					fontSize={READING_SIZES[size]}
					value={value}
					onChange={(text) => {
						const edit = { base: localEdit?.base ?? draft.content, value: text };
						setLocalEdit(edit);
						try { localStorage.setItem(cacheKey, JSON.stringify(edit)) } catch { /* 仍可手动保存 */ }
					}}
					onSaved={clearDraft}
				/>
				<div className="flex flex-wrap items-center gap-2 border-t border-border bg-[color-mix(in_oklab,var(--card)_68%,var(--surface))] px-3 py-2.5">
					<Button
						variant="outline"
						size="sm"
						disabled={story.busy || story.queueRunning || changedRemotely}
						onClick={() => {
							void story.saveChapter(chapterId, value).then((saved) => { if (saved) clearDraft(); });
						}}
					>
						<Save size={13} aria-hidden /> 保存修改
					</Button>
					{draft.status === "draft" && <ChapterAcceptance key={chapterId} draft={draft} disabled={dirty} />}
					<span className="min-w-[170px] flex-1 text-[11px] leading-relaxed text-muted-foreground">
						{changedRemotely
							? "已保存正文有新版本。请先复制当前修改，再重新载入并合并。"
							: "保存正文后可以确认故事状态；接受后本章状态将被固化，后续章节沿用。"}
					</span>
					{dirty && <Badge variant="outline">未保存修改</Badge>}
				</div>
				{story.queueRunning && (
					<p role="status" className="border-t border-border px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
						批量队列进行中，本页暂不修改草稿或接受章节；队列停下后再人工处理。
					</p>
				)}
				{hasBackup && (
					<div className="border-t border-border p-2">
						<DraftBackup chapterId={chapterId} summary={draft} />
					</div>
				)}
			</section>
		</div>
	);
}
