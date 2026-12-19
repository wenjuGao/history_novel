"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ArrowLeft, BookOpenText, ChevronLeft, ChevronRight, GripVertical, Languages, List, PanelsLeftRight } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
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
	{ value: "original", label: "原文", title: "仅看原文", icon: BookOpenText },
	{ value: "translation", label: "译文", title: "仅看译文", icon: Languages },
	{ value: "both", label: "对照", title: "原文与译文并排", icon: PanelsLeftRight },
] as const;
const fontLevels = [
	{ size: 15, label: "小" },
	{ size: 17, label: "中" },
	{ size: 19, label: "大" },
] as const;
const spineColors = ["bg-primary", "bg-[var(--copper)]", "bg-[var(--moss)]", "bg-[var(--amber)]", "bg-[var(--forest)]"];
const minSplit = 25;
const maxSplit = 75;
const paneClass = "min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6 sm:py-6";
const segClass = "inline-flex items-center gap-0.5 rounded-lg bg-muted p-[3px]";
const segButtonClass = (active: boolean) =>
	cn(
		"inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2.5 text-[12.5px] whitespace-nowrap transition-all disabled:pointer-events-none disabled:opacity-45",
		active ? "bg-surface font-semibold text-primary shadow-sm ring-1 ring-foreground/5" : "text-muted-foreground hover:text-foreground",
	);
const fontKey = "corpus-font-size";

function volumeOrdinal(name: string, index: number) {
	const digits = name.match(/\d+/)?.[0];
	return String(digits ? Number(digits) : index + 1).padStart(3, "0");
}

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
	const [fontLevel, setFontLevel] = useState(1);
	const splitRef = useRef<HTMLDivElement>(null);
	const readingRef = useRef<HTMLDivElement>(null);
	const translationRef = useRef<HTMLDivElement>(null);
	const tocRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		try {
			const stored = Number(localStorage.getItem(fontKey));
			if (Number.isInteger(stored) && stored >= 0 && stored < fontLevels.length) setFontLevel(stored);
		} catch {
			// 本机存储不可用时使用默认字号。
		}
	}, []);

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
	const volumeIndex = volumes.findIndex((item) => item.name === volume);
	const prevVolume = volumeIndex > 0 ? volumes[volumeIndex - 1] : null;
	const nextVolume = volumeIndex >= 0 && volumeIndex < volumes.length - 1 ? volumes[volumeIndex + 1] : null;
	const fontSize = fontLevels[fontLevel].size;

	function setFont(level: number) {
		const next = Math.max(0, Math.min(fontLevels.length - 1, level));
		setFontLevel(next);
		try {
			localStorage.setItem(fontKey, String(next));
		} catch {
			// 忽略存储不可用。
		}
	}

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

	function switchView(next: "directory" | "reading") {
		if (next === "reading") {
			if (!volume && volumes[0]) selectVolume(volumes[0].name);
			else setView("reading");
		} else {
			setView("directory");
		}
	}

	function focusActiveVolume() {
		const grid = tocRef.current;
		const active = grid?.querySelector<HTMLButtonElement>('[aria-current="true"]');
		if (!grid) return;
		if (!active) {
			grid.querySelector<HTMLButtonElement>("button")?.focus();
			return;
		}
		active.focus({ preventScroll: true });
		grid.scrollTop = Math.max(0, active.offsetTop - grid.clientHeight / 2 + active.offsetHeight / 2);
	}

	const volumeGridButton = (name: string, index: number, compact = false) => {
		const active = volume === name;
		return (
			<button
				key={name}
				type="button"
				aria-current={active ? "true" : undefined}
				onClick={() => selectVolume(name)}
				className={cn(
					"flex min-w-0 items-center gap-1.5 rounded-md text-left text-xs transition-colors",
					compact ? "h-[30px] px-1.5" : "h-[34px] px-2.5 text-[12.5px]",
					active
						? "bg-primary/10 font-semibold text-primary ring-1 ring-primary/25 ring-inset"
						: "text-muted-foreground hover:bg-muted hover:text-foreground",
				)}
			>
				<span className={cn("font-mono text-[9.5px] text-muted-foreground", !compact && "min-w-[2.4rem] text-[10.5px]", active && "opacity-75")}>
					{volumeOrdinal(name, index)}
				</span>
				<span className="truncate">{name}</span>
			</button>
		);
	};

	const corpusToolbar = (
		<div className="mb-3 flex min-h-[46px] shrink-0 flex-wrap items-center gap-2.5 border-b border-border pb-2.5">
			<Button
				type="button"
				size="icon-sm"
				variant="ghost"
				className="text-muted-foreground"
				aria-label={view === "reading" ? "返回卷目录" : "返回书目"}
				title={view === "reading" ? "返回卷目录" : "返回书目"}
				onClick={() => {
					if (view === "reading") setView("directory");
					else { setBook(""); setVolumes([]); setVolume(""); setContent(null); setTocOpen(false); setView("directory"); }
				}}
			>
				<ArrowLeft aria-hidden="true" />
			</Button>
			<div className="mr-1.5 flex min-w-0 flex-col gap-px">
				<strong className="truncate font-serif text-[17px] leading-tight font-semibold">{selectedBook?.name ?? ""}</strong>
				<small className="truncate text-[10.5px] text-muted-foreground">
					{selectedBook ? `${selectedBook.category} · ${selectedBook.volumeCount} 卷` : ""}
				</small>
			</div>
			<div className="flex-1" />
			<div role="tablist" aria-label="史料视图" className={segClass}>
				<button type="button" role="tab" aria-selected={view === "directory"} aria-pressed={view === "directory"} onClick={() => switchView("directory")} className={segButtonClass(view === "directory")}>
					<List size={14} aria-hidden="true" />目录
				</button>
				<button type="button" role="tab" aria-selected={view === "reading"} aria-pressed={view === "reading"} disabled={volumes.length === 0} onClick={() => switchView("reading")} className={segButtonClass(view === "reading")}>
					<BookOpenText size={14} aria-hidden="true" />正文
				</button>
			</div>
			{view === "reading" && (
				<div className="ml-0.5 flex items-center gap-1 border-l border-border pl-2">
					<Popover open={tocOpen} onOpenChange={setTocOpen}>
						<PopoverTrigger asChild>
							<Button type="button" size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label="卷目录" title="卷目录">
								<List aria-hidden="true" />
							</Button>
						</PopoverTrigger>
						<PopoverContent
							align="end"
							sideOffset={8}
							collisionPadding={12}
							aria-labelledby="corpus-toc-title"
							className="max-h-[min(24rem,var(--radix-popover-content-available-height))] w-[min(21.75rem,var(--radix-popover-content-available-width))] gap-0 overflow-hidden rounded-xl p-0"
							onOpenAutoFocus={(event) => {
								event.preventDefault();
								focusActiveVolume();
							}}
						>
							<PopoverTitle id="corpus-toc-title" className="flex shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-2.5 font-serif text-[13.5px] font-semibold">
								卷目录 <span className="text-[11px] font-normal text-muted-foreground">{volumes.length} 卷</span>
							</PopoverTitle>
							<nav ref={tocRef} aria-label="史料卷目录" className="grid min-h-0 flex-1 grid-cols-3 content-start gap-x-1 gap-y-0.5 overflow-y-auto overscroll-contain p-2">
								{volumes.map((item, index) => volumeGridButton(item.name, index, true))}
							</nav>
						</PopoverContent>
					</Popover>
					<div role="group" aria-label="阅读方式" className={segClass}>
						{modes.map(({ value, label, title, icon: Icon }) => (
							<button key={value} type="button" aria-pressed={mode === value} title={title} onClick={() => setMode(value)} className={segButtonClass(mode === value)}>
								<Icon size={14} aria-hidden="true" />{label}
							</button>
						))}
					</div>
				</div>
			)}
		</div>
	);

	return (
		<div className={cn("flex h-full min-h-0 w-full flex-col", book && "mx-auto max-w-[92rem] px-2 py-3 sm:px-6 sm:py-5")}>
			{error && <Alert variant="destructive" className="mb-3 shrink-0"><AlertTitle>读取失败</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
			{!book ? (
				<section aria-label="史料书目" className="min-h-0 w-full flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
					<div className="mx-auto w-full max-w-[72rem] px-4 py-5 sm:px-6 sm:py-6">
						<header className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
							<h1 className="font-serif text-[25px] tracking-[0.02em]">史料书架</h1>
							{books.length > 0 && (
								<p className="text-xs text-muted-foreground">
									{books.length} 部古籍 · {books.reduce((total, item) => total + item.volumeCount, 0).toLocaleString()} 卷 · 原文只读本机
								</p>
							)}
						</header>
						{loading ? <p role="status" className="text-sm text-muted-foreground">正在读取书目……</p> : books.length === 0 ? (
							<p className="text-sm text-muted-foreground">请按 README 下载古籍数据包或运行 <code>npm run corpus:fetch</code>，再执行 <code>npm run corpus:setup</code> 建立索引。</p>
						) : (
							<ul className="grid grid-cols-2 gap-x-3.5 gap-y-4 min-[480px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-6">
								{books.map((item, index) => (
									<li key={item.id} className="min-w-0">
										<button
											type="button"
											onClick={() => { setBook(item.id); setVolumes([]); setVolume(""); setContent(null); setView("directory"); setTocOpen(false); }}
											className="group flex w-full flex-col gap-[7px] text-left"
										>
											<span className="relative flex aspect-[4/4.7] w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-[3px_8px_8px_3px] bg-gradient-to-br from-surface via-card to-[#f4f1e7] py-3 pr-2 pl-3.5 shadow-[inset_0_0_0_1px_var(--border),0_8px_14px_-12px_rgba(32,43,42,0.35)] transition-[transform,box-shadow] duration-200 group-hover:-translate-y-[3px] group-hover:shadow-[inset_0_0_0_1px_var(--line-strong),0_16px_22px_-16px_rgba(32,43,42,0.45)] dark:to-[#1b2220] dark:shadow-[inset_0_0_0_1px_var(--border),0_8px_14px_-12px_rgba(0,0,0,0.6)]">
												<span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-[5px] opacity-55", spineColors[index % spineColors.length])} />
												<span aria-hidden="true" className="absolute inset-y-0 left-[5px] w-1.5 bg-gradient-to-r from-foreground/10 to-transparent" />
												<span className="text-[10px] tracking-[0.14em] text-muted-foreground">{item.category}</span>
												<span className="text-center font-serif text-[17px] leading-[1.3] font-semibold tracking-[0.08em] break-all text-foreground">{item.name}</span>
											</span>
											<span className="flex items-center justify-between px-0.5 text-[11px] text-muted-foreground">
												<span className="truncate">{item.category}</span>
												<span className="shrink-0 font-mono text-[10.5px] text-muted-foreground/80">{item.volumeCount} 卷</span>
											</span>
										</button>
									</li>
								))}
							</ul>
						)}
					</div>
				</section>
			) : (
				<section className="flex min-h-0 flex-1 flex-col">
					{corpusToolbar}
					{view === "directory" ? (
						<div aria-label="史料目录" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
							{loading && !volumes.length ? <p role="status" className="px-2 text-sm text-muted-foreground">正在读取卷目录……</p> : volumes.length === 0 ? (
								<p className="px-2 text-sm text-muted-foreground">该书暂无已索引的卷。</p>
							) : (
								<div className="grid grid-cols-2 gap-x-3 gap-y-0.5 rounded-xl border border-border bg-surface p-2 md:grid-cols-3 xl:grid-cols-4">
									{volumes.map((item, index) => volumeGridButton(item.name, index))}
								</div>
							)}
						</div>
					) : (
						<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
							<div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-card/65 px-4 py-2.5 sm:px-5">
								<div className="flex min-w-0 flex-col gap-0.5">
									<h2 className="truncate font-serif text-base font-semibold">{currentVolume?.name ?? volume}</h2>
									<p className="truncate text-[10.5px] text-muted-foreground">
										{currentVolume ? (
											<>
												{sourceUrl ? <a href={sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">维基文库</a> : "维基文库"}贡献者
												{currentVolume.oldid && ` · 版本 ${currentVolume.oldid}`} · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">CC BY-SA 4.0</a>
											</>
										) : "正在读取本卷……"}
									</p>
								</div>
								<div className="flex shrink-0 items-center gap-2">
									<div role="group" aria-label="正文字号" className="inline-flex h-[30px] items-center gap-px rounded-lg bg-muted p-0.5">
										<button type="button" aria-label="减小字号" title="减小字号" disabled={fontLevel === 0} onClick={() => setFont(fontLevel - 1)} className="grid h-[26px] w-7 place-items-center rounded-md text-[11.5px] font-semibold text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:pointer-events-none disabled:opacity-40">
											A−
										</button>
										<span className="min-w-[18px] text-center text-[11.5px] text-muted-foreground">{fontLevels[fontLevel].label}</span>
										<button type="button" aria-label="增大字号" title="增大字号" disabled={fontLevel === fontLevels.length - 1} onClick={() => setFont(fontLevel + 1)} className="grid h-[26px] w-7 place-items-center rounded-md text-[11.5px] font-semibold text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:pointer-events-none disabled:opacity-40">
											A+
										</button>
									</div>
									<span className="h-[18px] w-px bg-border" aria-hidden="true" />
									<div role="group" aria-label="切换卷" className="inline-flex items-center gap-0.5">
										<button type="button" disabled={!prevVolume} onClick={() => prevVolume && selectVolume(prevVolume.name)} className="inline-flex h-[30px] items-center gap-0.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40">
											<ChevronLeft size={14} aria-hidden="true" />上一卷
										</button>
										<button type="button" disabled={!nextVolume} onClick={() => nextVolume && selectVolume(nextVolume.name)} className="inline-flex h-[30px] items-center gap-0.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40">
											下一卷<ChevronRight size={14} aria-hidden="true" />
										</button>
									</div>
								</div>
							</div>
							{currentVolume ? (
								<>
									<div
										ref={splitRef}
										className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]"
										style={{ gridTemplateColumns: mode === "both" ? `minmax(0, ${split}fr) 14px minmax(0, ${100 - split}fr)` : "minmax(0,1fr)" }}
									>
										{mode !== "translation" && (
											<div ref={readingRef} id="corpus-original" aria-label="史料原文" role="region" tabIndex={0} className={paneClass}>
												<article className="mx-auto w-full max-w-[46rem]" lang="zh-Hant">
													{mode === "both" && (
														<div className="mb-3 flex items-center gap-2 text-[11px] font-semibold tracking-[0.1em] text-muted-foreground after:h-px after:flex-1 after:bg-border">原文</div>
													)}
													<div className="space-y-3 font-serif leading-[1.88] tracking-[0.01em] break-words text-foreground" style={{ fontSize: `${fontSize}px` }}>
														{currentVolume.text.split(/\r?\n+/).filter((paragraph) => paragraph.trim()).map((paragraph, index) => (
															<p key={index} className="indent-[2em] whitespace-pre-wrap">{paragraph}</p>
														))}
													</div>
												</article>
											</div>
										)}
										{mode === "both" && (
											<div
												role="separator"
												aria-label="调整原文和译文宽度"
												aria-orientation="vertical"
												aria-controls="corpus-original"
												aria-valuemin={minSplit}
												aria-valuemax={maxSplit}
												aria-valuenow={split}
												aria-valuetext={`原文 ${split}%，译文 ${100 - split}%`}
												tabIndex={0}
												className="flex touch-none cursor-col-resize items-center justify-center border-x border-border bg-muted/60 text-muted-foreground select-none hover:bg-primary/10 focus-visible:bg-primary/10"
												onPointerDown={(event) => {
													if (event.isPrimary && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
												}}
												onPointerMove={dragSplit}
												onKeyDown={(event) => {
													const values: Record<string, number> = { ArrowLeft: split - 5, ArrowRight: split + 5, Home: minSplit, End: maxSplit };
													if (!Object.hasOwn(values, event.key)) return;
													event.preventDefault();
													resizeSplit(values[event.key]);
												}}
											>
												<GripVertical className="size-3" aria-hidden="true" />
											</div>
										)}
										{mode !== "original" && (
											<div ref={translationRef} aria-label="史料译文" role="region" tabIndex={0} className={paneClass}>
												<article className="mx-auto w-full max-w-[46rem]" lang="zh-Hans">
													{mode === "both" && (
														<div className="mb-3 flex items-center gap-2 text-[11px] font-semibold tracking-[0.1em] text-muted-foreground after:h-px after:flex-1 after:bg-border">白话译文</div>
													)}
													{!currentVolume.translations.length ? (
														<div className="mx-auto flex max-w-[27rem] flex-col items-center justify-center gap-2.5 px-5 py-14 text-center">
															<span className="mb-0.5 grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
																<Languages size={22} aria-hidden="true" />
															</span>
															<strong className="font-serif text-base font-semibold text-foreground">本卷暂无已收录的译文</strong>
															<p className="text-xs leading-[1.7] text-muted-foreground">译文来自离线预翻，仅覆盖部分卷次与记事。可切换到「原文」阅读，或稍后再来查看。</p>
															<Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => setMode("original")}>
																<BookOpenText aria-hidden="true" />只看原文
															</Button>
														</div>
													) : (
														<>
															<p className="mb-3.5 rounded-lg bg-secondary px-2.5 py-2 text-[11.5px] leading-[1.65] text-muted-foreground">
																已收录 {currentVolume.translations.length} 条记事的译文，覆盖本卷部分内容；未收录段落请以原文为准。
															</p>
															<div className="space-y-3 font-serif leading-[1.88] tracking-[0.01em] break-words text-foreground" style={{ fontSize: `${fontSize}px` }}>
																{currentVolume.translations.map((entry, index, entries) => (
																	<div key={entry.id}>
																		{entry.yearLabel && entry.yearLabel !== entries[index - 1]?.yearLabel && (
																			<h4 className="mt-5 mb-2 font-sans text-xs font-semibold tracking-[0.06em] text-muted-foreground">{entry.yearLabel}</h4>
																		)}
																		<p className="indent-[2em] whitespace-pre-wrap">{entry.text}</p>
																	</div>
																))}
															</div>
														</>
													)}
												</article>
											</div>
										)}
									</div>
									<div className="flex shrink-0 flex-wrap justify-between gap-x-3 gap-y-1 border-t border-border bg-card px-4 py-2 text-[10.5px] text-muted-foreground sm:px-5">
										<span>原文来自维基文库，遵循 CC BY-SA 4.0 署名与相同方式共享</span>
										<span className="font-mono">{currentVolume.name} / {selectedBook?.volumeCount ?? volumes.length}</span>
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
