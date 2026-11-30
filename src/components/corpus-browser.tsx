"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

type Book = { id: string; name: string; category: string; volumeCount: number };
type Volume = { name: string; text: string; sourceUrl: string; oldid: string };

export function CorpusBrowser() {
	const [books, setBooks] = useState<Book[]>([]);
	const [book, setBook] = useState("");
	const [volumes, setVolumes] = useState<Array<{ name: string }>>([]);
	const [volume, setVolume] = useState("");
	const [content, setContent] = useState<Volume | null>(null);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [view, setView] = useState<"directory" | "reading">("directory");
	const [tocOpen, setTocOpen] = useState(true);
	const readingRef = useRef<HTMLDivElement>(null);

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

	useEffect(() => {
		readingRef.current?.scrollTo({ top: 0 });
	}, [volume, view]);

	const selectedBook = books.find((item) => item.id === book);
	const sourceUrl = content?.sourceUrl.startsWith("https://zh.wikisource.org/") ? content.sourceUrl : "";

	function selectVolume(name: string) {
		if (volume !== name) {
			setContent(null);
			setVolume(name);
		}
		setView("reading");
		readingRef.current?.scrollTo({ top: 0 });
	}

	function volumeButton(name: string, index: number, layout: "directory" | "rail" | "chips") {
		return (
			<button key={name} type="button" aria-current={volume === name ? "true" : undefined}
				onClick={() => selectVolume(name)}
				className={cn(
					"flex items-center gap-1.5 rounded-sm border px-2 py-1 text-[12px] transition-colors",
					layout !== "chips" && "w-full text-left",
					layout === "directory" && "bg-surface px-3 py-2.5",
					volume === name ? "border-primary/30 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
				)}>
				<span className="font-mono text-[10px]">{String(index + 1).padStart(2, "0")}</span>
				<span className={cn("truncate", layout === "chips" ? "max-w-[9rem]" : "min-w-0 flex-1")}>{name}</span>
			</button>
		);
	}

	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden">
			<div className="mx-auto flex h-full min-h-0 w-full max-w-[72rem] flex-col gap-6 px-6 py-8">
				<header className="shrink-0">
					<h1 className="font-serif text-[22px] text-primary">史料</h1>
					<p className="mt-2 text-[12px] text-muted-foreground">按书目和卷目浏览本机已索引的原文。采集完成不代表史实已核定。</p>
				</header>
				{error && <Alert variant="destructive"><AlertTitle>读取失败</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
				{!book ? (
					<section aria-label="史料书目" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
						<h2 className="mb-3 font-serif text-[16px]">书目</h2>
						{loading ? <p>正在读取书目……</p> : books.length === 0 ? (
							<p className="text-sm text-muted-foreground">本机尚未建立史料索引，请先执行 <code>npm run corpus:index</code>。</p>
						) : (
							<ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
								{books.map((item) => (
									<li key={item.id}>
										<button type="button" onClick={() => { setBook(item.id); setVolumes([]); setVolume(""); setContent(null); setView("directory"); setTocOpen(true); }}
											className="flex w-full items-center justify-between rounded-sm border border-border bg-surface px-4 py-3 text-left hover:bg-muted">
											<span className="font-serif">{item.name}</span>
											<span className="text-xs text-muted-foreground">{item.category} · {item.volumeCount} 卷</span>
										</button>
									</li>
								))}
							</ul>
						)}
					</section>
				) : (
					<section className="flex min-h-0 flex-1 flex-col gap-4">
						<div className="flex items-center gap-3">
							<button type="button" onClick={() => { setBook(""); setVolume(""); setContent(null); }} className="text-sm text-primary hover:underline">返回书目</button>
							<h2 className="font-serif text-[18px]">{selectedBook?.name}</h2>
						</div>
						<Tabs value={view} onValueChange={(value) => {
							if (value === "reading" && !volume && volumes[0]) selectVolume(volumes[0].name);
							else if (value === "directory" || value === "reading") setView(value);
						}}>
							<TabsList>
								<TabsTrigger value="directory">目录</TabsTrigger>
								<TabsTrigger value="reading" disabled={volumes.length === 0}>正文</TabsTrigger>
							</TabsList>
						</Tabs>
						{view === "directory" ? (
							<div aria-label="史料目录" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
								<h3 className="mb-3 font-serif text-[16px]">卷目录 · {volumes.length} 卷</h3>
								{loading && !volume ? <p className="text-sm">正在读取卷目录……</p> : volumes.length === 0 ? (
									<p className="text-sm text-muted-foreground">该书暂无已索引的卷。</p>
								) : (
									<div className="flex flex-col gap-1.5">{volumes.map((item, index) => volumeButton(item.name, index, "directory"))}</div>
								)}
							</div>
						) : (
							<div className="flex min-h-0 flex-1 gap-4">
								<aside className="hidden min-h-0 w-40 shrink-0 flex-col gap-1.5 sm:flex lg:w-56">
									<p className="text-[11px] tracking-[0.16em] text-muted-foreground uppercase">正文目录 · {volumes.length} 卷</p>
									<nav aria-label="史料卷目录" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pr-1">
										{volumes.map((item, index) => volumeButton(item.name, index, "rail"))}
									</nav>
								</aside>
								<div ref={readingRef} aria-label="史料原文" tabIndex={0} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pr-1">
									<Collapsible open={tocOpen} onOpenChange={setTocOpen} className="sticky top-0 z-10 -mx-1 hidden flex-col gap-1.5 bg-background px-1 pb-1.5 max-sm:flex">
										<CollapsibleTrigger asChild>
											<button type="button" className="flex w-fit items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground">
												<ChevronDown className={cn("size-3.5 transition-transform", tocOpen && "rotate-180")} aria-hidden />
												正文目录 · 共 {volumes.length} 卷 · <span className="truncate text-foreground">{volume}</span>
											</button>
										</CollapsibleTrigger>
										<CollapsibleContent>
											<div className="flex max-h-40 flex-wrap items-center gap-1.5 overflow-y-auto overscroll-contain">
												{volumes.map((item, index) => volumeButton(item.name, index, "chips"))}
											</div>
										</CollapsibleContent>
									</Collapsible>
									<article className="mx-auto flex w-full max-w-[var(--reading-measure)] flex-col gap-4">
										{loading && volume ? <p>正在读取原文……</p> : content ? (
											<>
												<header className="flex flex-col gap-2 border-b border-border pb-4 text-center">
													<h3 className="font-serif text-[20px] text-foreground">{content.name}</h3>
													<p className="text-xs leading-relaxed text-muted-foreground">
														来源：{sourceUrl ? <a href={sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline">维基文库</a> : "维基文库"}贡献者
														{content.oldid && ` · 版本 ${content.oldid}`} · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer" className="text-primary underline">CC BY-SA 4.0</a>
													</p>
												</header>
												<div className="whitespace-pre-wrap break-words font-serif text-[17px] leading-[1.9]">{content.text}</div>
											</>
										) : <p className="text-sm text-muted-foreground">请选择一卷查看原文。</p>}
									</article>
								</div>
							</div>
						)}
					</section>
				)}
			</div>
		</div>
	);
}
