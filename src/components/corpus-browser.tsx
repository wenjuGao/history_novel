"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ArrowLeft, BookOpenText, GripVertical, Languages, List, PanelsLeftRight } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type Book = { id: string; name: string; category: string; volumeCount: number };
type Volume = {
	name: string;
	text: string;
	sourceUrl: string;
	oldid: string;
	translations: Array<{ id: string; yearLabel: string; text: string }>;
};

const modes = [
	{ value: "original", label: "仅正文", icon: BookOpenText },
	{ value: "translation", label: "仅译文", icon: Languages },
	{ value: "both", label: "正文与译文", icon: PanelsLeftRight },
] as const;
const minSplit = 25;
const maxSplit = 75;
const paneClass = "min-h-0 min-w-0 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
const articleClass = "mx-auto w-full max-w-[46rem] px-3 py-5 sm:px-8 sm:py-8 lg:px-10";
const proseClass = "font-serif text-[16px] leading-[1.95] break-words sm:text-[18px]";

export function CorpusBrowser() {
	const [books, setBooks] = useState<Book[]>([]);
	const [book, setBook] = useState("");
	const [volumes, setVolumes] = useState<Array<{ name: string }>>([]);
	const [volume, setVolume] = useState("");
	const [content, setContent] = useState<Volume | null>(null);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [view, setView] = useState<"directory" | "reading">("directory");
	const [tocOpen, setTocOpen] = useState(false);
	const [mode, setMode] = useState<(typeof modes)[number]["value"]>("original");
	const [split, setSplit] = useState(50);
	const splitRef = useRef<HTMLDivElement>(null);
	const readingRef = useRef<HTMLDivElement>(null);
	const translationRef = useRef<HTMLDivElement>(null);
	const tocRef = useRef<HTMLElement>(null);

	useEffect(() => {
		const controller = new AbortController();
		async function load() {
			setLoading(true);
			setError("");
			try {
				const params = new URLSearchParams();
				if (book) params.set("book", book);
				if (volume) params.set("volume", volume);
				const response = await fetch(`/api/corpus?${params}`, { signal: controller.signal, cache: "no-store" });
				const result = await response.json() as { books?: Book[]; volumes?: Array<{ name: string }>; volume?: Volume; error?: string };
				if (controller.signal.aborted) return;
				if (!response.ok) throw new Error(result.error ?? "无法读取史料。");
				if (!book) setBooks(result.books ?? []);
				else if (!volume) setVolumes(result.volumes ?? []);
				else setContent(result.volume ?? null);
			} catch (cause) {
				if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "无法读取史料。");
			} finally {
				if (!controller.signal.aborted) setLoading(false);
			}
		}
		void load();
		return () => controller.abort();
	}, [book, volume]);

	const selectedBook = books.find((item) => item.id === book);
	const sourceUrl = content?.sourceUrl.startsWith("https://zh.wikisource.org/") ? content.sourceUrl : "";
	const currentVolume = content?.name === volume ? content : null;

	function resizeSplit(value: number) {
		setSplit(Math.round(Math.max(minSplit, Math.min(maxSplit, value))));
	}

	function dragSplit(event: PointerEvent<HTMLDivElement>) {
		if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
		const bounds = splitRef.current?.getBoundingClientRect();
		const handleWidth = event.currentTarget.offsetWidth;
		if (bounds && bounds.width > handleWidth) {
			resizeSplit((event.clientX - bounds.left - handleWidth / 2) / (bounds.width - handleWidth) * 100);
		}
	}

	function selectVolume(name: string) {
		if (volume !== name) {
			setContent(null);
			setVolume(name);
		}
		setView("reading");
		setTocOpen(false);
		readingRef.current?.scrollTo({ top: 0 });
		translationRef.current?.scrollTo({ top: 0 });
	}

	function volumeButton(name: string) {
		return (
			<button key={name} type="button" aria-current={volume === name ? "true" : undefined}
				onClick={() => selectVolume(name)}
				className={cn(
					"block w-full rounded-md px-3 py-2.5 text-left text-sm break-words transition-colors",
					volume === name ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
				)}>
				<span>{name}</span>
			</button>
		);
	}

	return (
		<div className={cn("flex h-full min-h-0 w-full flex-col",
			book && "mx-auto max-w-[92rem] gap-4 px-2 py-3 sm:px-6 sm:py-6")}>
			{error && <Alert variant="destructive"><AlertTitle>读取失败</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
			{!book ? (
				<section aria-label="史料书目" className="min-h-0 w-full flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
					<div className="mx-auto w-full max-w-5xl px-4 py-3 sm:px-6 sm:py-6">
						<h1 className="my-5 font-serif text-2xl sm:text-3xl">史料书架</h1>
						{loading ? <p role="status">正在读取书目……</p> : books.length === 0 ? (
							<p className="text-sm text-muted-foreground">请按 README 下载古籍数据包或运行 <code>npm run corpus:fetch</code>，再执行 <code>npm run corpus:setup</code> 建立索引。</p>
						) : (
							<ul className="grid grid-cols-2 gap-4 pb-4 sm:grid-cols-4 sm:gap-6 lg:grid-cols-6">
								{books.map((item) => (
									<li key={item.id}>
										<button type="button" onClick={() => { setBook(item.id); setVolumes([]); setVolume(""); setContent(null); setView("directory"); setTocOpen(false); }}
											className="group flex w-full flex-col gap-2 rounded-lg text-left">
											<span className="flex aspect-[4/5] w-full items-center justify-center rounded-r-lg rounded-l-sm border border-border border-l-4 border-l-primary/40 bg-surface px-2 text-center font-serif text-lg shadow-sm transition-colors group-hover:bg-muted sm:text-xl">
												{item.name}
											</span>
											<span className="text-xs text-muted-foreground">{item.category} · {item.volumeCount} 卷</span>
										</button>
									</li>
								))}
							</ul>
						)}
					</div>
				</section>
			) : (
				<section className="flex min-h-0 flex-1 flex-col gap-3">
					<header className="flex shrink-0 items-center gap-2">
						<Button type="button" size="icon" variant="ghost" aria-label="返回书目" title="返回书目"
							onClick={() => { setBook(""); setVolume(""); setContent(null); }}>
							<ArrowLeft aria-hidden="true" />
						</Button>
						<h1 className="truncate font-serif text-lg">{selectedBook?.name}</h1>
					</header>
					<div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
						<Tabs value={view} onValueChange={(value) => {
							if (value === "reading" && !volume && volumes[0]) selectVolume(volumes[0].name);
							else if (value === "directory" || value === "reading") setView(value);
						}}>
							<TabsList>
								<TabsTrigger value="directory">目录</TabsTrigger>
								<TabsTrigger value="reading" disabled={volumes.length === 0}>正文</TabsTrigger>
							</TabsList>
						</Tabs>
						{view === "reading" && (
							<div role="group" aria-label="阅读工具" className="flex items-center gap-1">
								<Popover open={tocOpen} onOpenChange={setTocOpen}>
									<Tooltip>
										<TooltipTrigger asChild>
											<PopoverTrigger asChild>
												<Button type="button" size="icon" variant="ghost" aria-label="卷目录">
													<List aria-hidden="true" />
												</Button>
											</PopoverTrigger>
										</TooltipTrigger>
										<TooltipContent>卷目录</TooltipContent>
									</Tooltip>
									<PopoverContent align="end" sideOffset={8} collisionPadding={12} aria-labelledby="corpus-toc-title"
										className="max-h-[min(28rem,var(--radix-popover-content-available-height))] w-[min(20rem,var(--radix-popover-content-available-width))] gap-0 overflow-hidden p-0"
										onOpenAutoFocus={(event) => {
											const active = tocRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"]');
											if (!active) return;
											event.preventDefault();
											active.focus();
										}}>
										<PopoverTitle id="corpus-toc-title" className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
											卷目录 <span className="text-xs font-normal text-muted-foreground">{volumes.length} 卷</span>
										</PopoverTitle>
										<nav ref={tocRef} aria-label="史料卷目录" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
											{volumes.map((item) => volumeButton(item.name))}
										</nav>
									</PopoverContent>
								</Popover>
								<div role="group" aria-label="阅读方式" className="flex gap-1 rounded-lg bg-muted p-1">
									{modes.map(({ value, label, icon: Icon }) => (
										<Tooltip key={value}>
											<TooltipTrigger asChild>
												<Button type="button" size="icon" variant="ghost"
													className="aria-pressed:bg-surface aria-pressed:text-primary aria-pressed:shadow-sm"
													aria-pressed={mode === value} aria-label={label} onClick={() => setMode(value)}>
													<Icon aria-hidden="true" />
												</Button>
											</TooltipTrigger>
											<TooltipContent>{label}</TooltipContent>
										</Tooltip>
									))}
								</div>
							</div>
						)}
					</div>
					{view === "directory" ? (
						<div aria-label="史料目录" className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-3 sm:p-5">
							<h2 className="mb-3 px-3 font-serif text-lg">卷目录 <span className="ml-1 text-xs text-muted-foreground">{volumes.length} 卷</span></h2>
							{loading && !volumes.length ? <p role="status" className="px-3 text-sm">正在读取卷目录……</p> : volumes.length === 0 ? (
								<p className="px-3 text-sm text-muted-foreground">该书暂无已索引的卷。</p>
							) : (
								<div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{volumes.map((item) => volumeButton(item.name))}</div>
							)}
						</div>
					) : (
						<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-surface">
							{currentVolume ? (
								<>
									<header className="shrink-0 border-b border-border px-3 py-3 text-center sm:py-4">
										<h2 className="font-serif text-lg break-words sm:text-2xl">{currentVolume.name}</h2>
										<p className="mt-1 text-xs leading-relaxed text-muted-foreground">
											{sourceUrl ? <a href={sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline">维基文库</a> : "维基文库"}贡献者
											{currentVolume.oldid && ` · 版本 ${currentVolume.oldid}`} · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer" className="text-primary underline">CC BY-SA 4.0</a>
										</p>
									</header>
									<div ref={splitRef} className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]"
										style={{ gridTemplateColumns: mode === "both" ? `minmax(0, ${split}fr) 1rem minmax(0, ${100 - split}fr)` : "minmax(0,1fr)" }}>
										{mode !== "translation" && (
											<div ref={readingRef} id="corpus-original" aria-label="史料原文" role="region" tabIndex={0} className={paneClass}>
												<article className={articleClass}>
													{mode === "both" && <h3 className="mb-4 text-sm font-medium text-muted-foreground">正文</h3>}
													<div className={cn(proseClass, "space-y-4")}>
														{currentVolume.text.split(/\r?\n+/).filter((paragraph) => paragraph.trim()).map((paragraph, index) => (
															<p key={index} className="whitespace-pre-wrap indent-[2em]">{paragraph}</p>
														))}
													</div>
												</article>
											</div>
										)}
										{mode === "both" && (
											<div role="separator" aria-label="调整正文和译文宽度" aria-orientation="vertical"
												aria-controls="corpus-original" aria-valuemin={minSplit} aria-valuemax={maxSplit} aria-valuenow={split}
												aria-valuetext={`正文 ${split}%，译文 ${100 - split}%`} tabIndex={0}
												className="flex touch-none cursor-col-resize select-none items-center justify-center border-x border-border bg-muted/50 text-muted-foreground hover:bg-primary/10 focus-visible:bg-primary/10"
												onPointerDown={(event) => {
													if (event.isPrimary && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
												}}
												onPointerMove={dragSplit}
												onKeyDown={(event) => {
													const values: Record<string, number> = { ArrowLeft: split - 5, ArrowRight: split + 5, Home: minSplit, End: maxSplit };
													if (!Object.hasOwn(values, event.key)) return;
													event.preventDefault();
													resizeSplit(values[event.key]);
												}}>
												<GripVertical className="size-3.5" aria-hidden="true" />
											</div>
										)}
										{mode !== "original" && (
											<div ref={translationRef} aria-label="史料译文" role="region" tabIndex={0} className={paneClass}>
												<article className={articleClass} lang="zh-Hans">
													<h3 className="mb-2 text-sm font-medium">白话译文</h3>
													{!currentVolume.translations.length ? (
														<p className="text-sm break-words text-muted-foreground">本卷暂无已收录的译文。</p>
													) : (
														<>
															<p className="mb-6 text-xs leading-relaxed break-words text-muted-foreground">已收录 {currentVolume.translations.length} 条记事的译文，覆盖本卷部分内容。</p>
															<div className={cn(proseClass, "space-y-4")}>
																{currentVolume.translations.map((entry, index, entries) => (
																	<div key={entry.id}>
																		{entry.yearLabel && entry.yearLabel !== entries[index - 1]?.yearLabel && (
																			<h4 className="mb-2 text-sm font-medium text-muted-foreground">{entry.yearLabel}</h4>
																		)}
																		<p className="whitespace-pre-wrap indent-[2em]">{entry.text}</p>
																	</div>
																))}
															</div>
														</>
													)}
												</article>
											</div>
										)}
									</div>
								</>
							) : (
								<p role="status" className="p-5 text-sm text-muted-foreground">{error ? "暂时无法显示本卷。" : "正在读取本卷……"}</p>
							)}
						</div>
					)}
				</section>
			)}
		</div>
	);
}
