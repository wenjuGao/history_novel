"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
	CircleAlert,
	ClipboardCopy,
	Download,
	ExternalLink,
	LoaderCircle,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { useProject } from "@/components/project-workspace";
import { useStory } from "@/components/story-provider";
import {
	formatChapterText,
	formatManuscriptText,
	PUBLISH_PLATFORMS,
} from "@/lib/publish-platforms.mjs";

type DetectionView = {
	suspected: number;
	passed: boolean;
	threshold: number;
	riskLevel: string;
	requestId: string | null;
	detectedAt: string;
};

type PublicationView = {
	platform: string;
	publishedAt: string;
	url: string;
	stale: boolean;
};

type ChapterOverview = {
	chapterId: string;
	chapterTitle: string;
	index: number;
	chars: number;
	contentHash: string;
	detection: DetectionView | null;
	publications: PublicationView[];
};

type OverviewResponse = {
	chapters: ChapterOverview[];
	configured: boolean;
	error?: string;
};

function formatTime(value: string) {
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN");
}

async function copyText(text: string) {
	if (!text.trim()) {
		toast.error("没有可复制的内容。");
		return;
	}
	try {
		await navigator.clipboard.writeText(text);
		toast.success("已复制，可直接粘贴到作家后台。");
	} catch {
		toast.error("复制失败：请确认浏览器允许本页访问剪贴板。");
	}
}

/** 投稿发布视图：格式适配、AIGC 自检闸门、跳转作家后台与逐平台手动确认发布。 */
export function PublishPanel() {
	const { project } = useProject();
	const story = useStory();
	const [overview, setOverview] = useState<OverviewResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [failed, setFailed] = useState("");
	const [platformId, setPlatformId] = useState(PUBLISH_PLATFORMS[0].id);
	const [busy, setBusy] = useState("");
	const [confirming, setConfirming] = useState<ChapterOverview | null>(null);
	const [confirmUrl, setConfirmUrl] = useState("");
	const [confirmed, setConfirmed] = useState(false);

	const platform = PUBLISH_PLATFORMS.find((item) => item.id === platformId) ?? PUBLISH_PLATFORMS[0];

	const refresh = useCallback(async () => {
		setFailed("");
		try {
			const response = await fetch(`/api/projects/${project.id}/publications`, { cache: "no-store" });
			const result = (await response.json()) as OverviewResponse;
			if (!response.ok) throw new Error(result.error ?? "无法读取发布状态。");
			setOverview(result);
		} catch (cause) {
			setFailed(cause instanceof Error ? cause.message : "无法读取发布状态。");
		} finally {
			setLoading(false);
		}
	}, [project.id]);

	useEffect(() => {
		setLoading(true);
		void refresh();
	}, [refresh]);

	const contents = useMemo(
		() => new Map((story.data?.chapters ?? []).map((chapter) => [chapter.chapterId, chapter.content])),
		[story.data],
	);

	const chapters = overview?.chapters ?? [];
	const bookTitle = story.plan?.title ?? "";

	function manuscriptFor() {
		return formatManuscriptText(
			bookTitle,
			chapters.map((chapter) => ({
				index: chapter.index,
				title: chapter.chapterTitle,
				content: contents.get(chapter.chapterId) ?? "",
			})),
		);
	}

	function downloadTxt(platformItem: (typeof PUBLISH_PLATFORMS)[number]) {
		const text = manuscriptFor();
		if (!text.trim()) {
			toast.error("还没有已接受且包含正文的章节，无法导出。");
			return;
		}
		const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = `${bookTitle || "未命名作品"}-${platformItem.name}.txt`;
		document.body.append(anchor);
		anchor.click();
		anchor.remove();
		URL.revokeObjectURL(url);
	}

	async function runDetect(chapter: ChapterOverview) {
		setBusy(`detect:${chapter.chapterId}`);
		try {
			const response = await fetch(`/api/projects/${project.id}/publications`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ action: "detect", chapterId: chapter.chapterId }),
			});
			const result = (await response.json()) as {
				passed?: boolean;
				suspected?: number;
				threshold?: number;
				error?: string;
			};
			if (!response.ok) throw new Error(result.error ?? "自检失败。");
			const suspected = Math.round(result.suspected ?? 0);
			if (result.passed) {
				toast.success(`第${chapter.index}章自检通过：疑似度 ${suspected}% < 阈值 ${result.threshold}%。`);
			} else {
				toast.error(`第${chapter.index}章自检未通过：疑似度 ${suspected}% ≥ 阈值 ${result.threshold}%，建议人工改写后再检。`);
			}
			await refresh();
		} catch (cause) {
			toast.error(cause instanceof Error ? cause.message : "自检失败。");
		} finally {
			setBusy("");
		}
	}

	function openConfirm(chapter: ChapterOverview) {
		setConfirming(chapter);
		setConfirmUrl("");
		setConfirmed(false);
	}

	async function submitPublish() {
		if (!confirming) return;
		setBusy(`publish:${confirming.chapterId}`);
		try {
			const response = await fetch(`/api/projects/${project.id}/publications`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					action: "publish",
					chapterId: confirming.chapterId,
					platform: platform.id,
					url: confirmUrl.trim(),
				}),
			});
			const result = (await response.json()) as { error?: string };
			if (!response.ok) throw new Error(result.error ?? "无法标记发布。");
			toast.success(`第${confirming.index}章已在「${platform.name}」登记为已发布。`);
			setConfirming(null);
			await refresh();
		} catch (cause) {
			toast.error(cause instanceof Error ? cause.message : "无法标记发布。");
		} finally {
			setBusy("");
		}
	}

	async function withdraw(chapter: ChapterOverview) {
		setBusy(`withdraw:${chapter.chapterId}`);
		try {
			const response = await fetch(`/api/projects/${project.id}/publications`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ action: "withdraw", chapterId: chapter.chapterId, platform: platform.id }),
			});
			const result = (await response.json()) as { error?: string };
			if (!response.ok) throw new Error(result.error ?? "无法撤回发布状态。");
			toast.success(`第${chapter.index}章在「${platform.name}」的发布登记已撤回。`);
			await refresh();
		} catch (cause) {
			toast.error(cause instanceof Error ? cause.message : "无法撤回发布状态。");
		} finally {
			setBusy("");
		}
	}

	return (
		<div className="mx-auto flex w-full max-w-[90rem] flex-col gap-5 px-6 py-6">
			<header className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 className="font-serif text-[18px] text-foreground">投稿发布</h2>
					<p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
						按平台格式复制正文、跳转作家后台并手动确认发布；标记发布前必须通过 AIGC 自检。平台规则以各自最新公告为准。
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Link
						href="/models"
						className="rounded-sm border border-border px-2.5 py-1 text-[12px] text-foreground transition-colors hover:bg-muted"
					>
						检测设置
					</Link>
					<Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
						<RefreshCw size={14} /> 刷新
					</Button>
				</div>
			</header>

			{failed && (
				<Alert variant="destructive">
					<CircleAlert />
					<AlertTitle>发布状态读取失败</AlertTitle>
					<AlertDescription>{failed}</AlertDescription>
				</Alert>
			)}

			{overview && !overview.configured && (
				<Alert>
					<ShieldCheck />
					<AlertTitle>发布自检尚未配置</AlertTitle>
					<AlertDescription>
						在本机 <code className="font-mono">.env.local</code> 配置 CONTENT_SECURITY_ACCESS_KEY_ID / CONTENT_SECURITY_ACCESS_KEY_SECRET 并重启服务后，才能运行 AI 生成检测并标记发布；接入点与阈值可在
						<a className="mx-1 underline underline-offset-2" href="/models">设置 · 百炼调用配置</a>
						中调整。凭据只由本机服务端读取。
					</AlertDescription>
				</Alert>
			)}

			<section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
				{PUBLISH_PLATFORMS.map((item) => {
					const count = chapters.filter((chapter) =>
						chapter.publications.some((publication) => publication.platform === item.id),
					).length;
					const active = item.id === platform.id;
					return (
						<div
							key={item.id}
							className={cn(
								"flex flex-col gap-2.5 rounded-md border px-4 py-3 transition-colors",
								active ? "border-primary/40 bg-primary/5 ring-1 ring-primary/25 ring-inset" : "border-border bg-surface",
							)}
						>
							<div className="flex items-center justify-between gap-2">
								<strong className="font-serif text-[14px] font-normal text-foreground">{item.name}</strong>
								<Badge variant={chapters.length > 0 && count === chapters.length ? "success" : "outline"}>
									已发布 {count}/{chapters.length}
								</Badge>
							</div>
							<p className="line-clamp-2 min-h-8 text-[11px] leading-relaxed text-muted-foreground">{item.notes[0]}</p>
							<div className="flex flex-wrap items-center gap-1.5">
								<Button
									size="xs"
									variant={active ? "default" : "outline"}
									aria-pressed={active}
									onClick={() => setPlatformId(item.id)}
								>
									{active ? "当前平台" : "查看进度"}
								</Button>
								<Button asChild size="xs" variant="ghost">
									<a href={item.studioUrl} target="_blank" rel="noreferrer">
										<ExternalLink /> 作家后台
									</a>
								</Button>
								<Button size="xs" variant="ghost" onClick={() => void copyText(manuscriptFor())}>
									<ClipboardCopy /> 复制整本
								</Button>
								<Button size="xs" variant="ghost" onClick={() => downloadTxt(item)}>
									<Download /> TXT
								</Button>
							</div>
						</div>
					);
				})}
			</section>

			<section className="flex flex-col gap-2.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h3 className="font-serif text-[15px] text-foreground">
						{platform.name} · 发布清单
						<span className="ml-2 text-[11px] text-muted-foreground">
							自检疑似度 ≥ 阈值判为未通过；正文改动后原自检与发布登记会标记失效。
						</span>
					</h3>
					{platform.strictAi && (
						<Badge variant="warning">
							<CircleAlert /> 该平台禁止 AI 生成正文，请确认内容合规
						</Badge>
					)}
				</div>
				<ul className="flex flex-col gap-1 rounded-md border border-border bg-surface px-3 py-2.5">
					{platform.notes.map((note) => (
						<li key={note} className="text-[11px] leading-relaxed text-muted-foreground">
							· {note}
						</li>
					))}
				</ul>

				{loading ? (
					<div className="flex flex-col gap-2">
						<Skeleton className="h-10" />
						<Skeleton className="h-28" />
					</div>
				) : chapters.length === 0 ? (
					<Alert>
						<CircleAlert />
						<AlertTitle>还没有可发布的章节</AlertTitle>
						<AlertDescription>
							只有已接受且包含正文的章节会出现在发布清单。请先在「正文创作」中生成并接受章节。
						</AlertDescription>
					</Alert>
				) : (
					<div className="rounded-md border border-border">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>章节</TableHead>
									<TableHead>字数</TableHead>
									<TableHead>AIGC 自检</TableHead>
									<TableHead>{platform.name} 发布状态</TableHead>
									<TableHead className="text-right">操作</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{chapters.map((chapter) => {
									const publication = chapter.publications.find((item) => item.platform === platform.id);
									const detecting = busy === `detect:${chapter.chapterId}`;
									const publishing = busy === `publish:${chapter.chapterId}`;
									const withdrawing = busy === `withdraw:${chapter.chapterId}`;
									return (
										<TableRow key={chapter.chapterId}>
											<TableCell className="font-serif text-[13px]">
												第{chapter.index}章 {chapter.chapterTitle}
											</TableCell>
											<TableCell className="font-mono text-[12px] text-muted-foreground">{chapter.chars}</TableCell>
											<TableCell>
												<div className="flex flex-col gap-1">
													{chapter.detection ? (
														<Badge variant={chapter.detection.passed ? "success" : "destructive"}>
															{chapter.detection.passed ? "通过" : "未通过"} · 疑似度{" "}
															{Math.round(chapter.detection.suspected)}%
														</Badge>
													) : (
														<Badge variant="outline">未检测</Badge>
													)}
													{chapter.detection && (
														<span className="text-[10px] text-muted-foreground">
															{formatTime(chapter.detection.detectedAt)} · 阈值 {chapter.detection.threshold}%
														</span>
													)}
												</div>
											</TableCell>
											<TableCell>
												{publication ? (
													<div className="flex flex-col gap-1">
														<div className="flex flex-wrap items-center gap-1.5">
															<Badge variant="success">已发布</Badge>
															{publication.stale && <Badge variant="warning">正文已变更</Badge>}
														</div>
														<span className="text-[10px] text-muted-foreground">
															{formatTime(publication.publishedAt)}
															{publication.url && (
																<>
																	{" · "}
																	<a
																		href={publication.url}
																		target="_blank"
																		rel="noreferrer"
																		className="underline underline-offset-2"
																	>
																		作品链接
																	</a>
																</>
															)}
														</span>
													</div>
												) : (
													<span className="text-[12px] text-muted-foreground">未发布</span>
												)}
											</TableCell>
											<TableCell>
												<div className="flex flex-wrap items-center justify-end gap-1">
													<Button size="xs" variant="outline" disabled={detecting} onClick={() => void runDetect(chapter)}>
														{detecting ? <LoaderCircle className="animate-spin" /> : <ShieldCheck />}
														{chapter.detection ? "重新自检" : "运行自检"}
													</Button>
													<Button
														size="xs"
														variant="ghost"
														onClick={() =>
															void copyText(
																formatChapterText(
																	chapter.index,
																	chapter.chapterTitle,
																	contents.get(chapter.chapterId) ?? "",
																),
															)
														}
													>
														<ClipboardCopy /> 复制正文
													</Button>
													{publication ? (
														<Button size="xs" variant="ghost" disabled={withdrawing} onClick={() => void withdraw(chapter)}>
															{withdrawing ? <LoaderCircle className="animate-spin" /> : null}
															撤回发布
														</Button>
													) : (
														<Button
															size="xs"
															variant="secondary"
															disabled={!chapter.detection?.passed || publishing}
															title={
																chapter.detection?.passed
																	? "复制正文并到作家后台完成发布后，登记发布状态。"
																	: "本章需先通过 AIGC 自检才能标记发布。"
															}
															onClick={() => openConfirm(chapter)}
														>
															确认发布
														</Button>
													)}
												</div>
											</TableCell>
										</TableRow>
									);
								})}
							</TableBody>
						</Table>
					</div>
				)}
			</section>

			<Dialog open={Boolean(confirming)} onOpenChange={(open) => !open && setConfirming(null)}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>
							确认发布 {confirming ? `第${confirming.index}章 ${confirming.chapterTitle}` : ""}
						</DialogTitle>
						<DialogDescription>
							请先在「{platform.name}」作家后台完成本章内容的上传与发布，再在这里登记。登记只记录本机状态，不会向平台发送任何请求。
						</DialogDescription>
					</DialogHeader>
					<div className="flex flex-col gap-3">
						<ul className="flex flex-col gap-1 rounded-md border border-border bg-muted/40 px-3 py-2">
							{platform.notes.map((note) => (
								<li key={note} className="text-[11px] leading-relaxed text-muted-foreground">
									· {note}
								</li>
							))}
						</ul>
						<div className="flex flex-col gap-1.5">
							<Label htmlFor="publish-url">作品/章节链接（可选）</Label>
							<Input
								id="publish-url"
								value={confirmUrl}
								onChange={(event) => setConfirmUrl(event.target.value)}
								placeholder="https://…"
							/>
						</div>
						<label className="flex items-start gap-2 text-[12px] leading-relaxed text-foreground">
							<Checkbox
								checked={confirmed}
								onCheckedChange={(value) => setConfirmed(value === true)}
								className="mt-0.5"
							/>
							我已在平台完成发布，并按平台要求完成 AI 生成内容声明与标识（如适用）。
						</label>
					</div>
					<DialogFooter>
						<Button variant="outline" size="sm" onClick={() => setConfirming(null)}>
							取消
						</Button>
						<Button
							size="sm"
							disabled={!confirmed || busy.startsWith("publish:")}
							onClick={() => void submitPublish()}
						>
							{busy.startsWith("publish:") ? <LoaderCircle className="animate-spin" /> : null}
							确认已发布
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{chapters.length > 0 && (
				<p className="text-[11px] leading-relaxed text-muted-foreground">
					发布辅助只在本机记录状态：不会自动上传，也无法调用平台的审核或 AI 检测接口。平台判定以其自身审核为准。
				</p>
			)}
		</div>
	);
}
