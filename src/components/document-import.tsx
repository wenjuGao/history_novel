"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { CheckCircle2, FileText, Folder, Library, LoaderCircle, RefreshCw, Upload, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type Document = { id: string; title: string; category: "history" | "reference"; corpusRef: string | null };

type CorpusStatus = {
	ready: boolean;
	volumes: number;
	pinned: boolean;
	pinning: { books: Array<{ id: string; name: string }>; pinnedAt: string } | null;
	personsIndexed: boolean;
	personsRows: number;
	scopeBooks: Array<{ id: string; name: string; volumes: number }>;
};

const uploadKinds: Array<{ value: "reference" | "history"; label: string; hint: string }> = [
	{ value: "reference", label: "参考小说", hint: "仅用于提取语言风格与章节节奏，不复制原文" },
	{ value: "history", label: "历史资料", hint: "作为史料补充，用于事件与制度细节核对" },
];

function SectionHead({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) {
	return (
		<div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
			<h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-foreground">
				<span className="text-muted-foreground">{icon}</span>
				{title}
			</h3>
			{hint && <small className="text-[11px] text-muted-foreground/80">{hint}</small>}
		</div>
	);
}

function FmtChip({ children }: { children: string }) {
	return (
		<span className="inline-flex h-[19px] items-center rounded-[4px] bg-surface px-1.5 font-mono text-[9.5px] tracking-[0.04em] text-muted-foreground ring-1 ring-border ring-inset">
			{children}
		</span>
	);
}

function fmtBytes(bytes: number) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function DocumentImport({
	projectId,
	onImported,
}: {
	projectId: string;
	onImported?: () => void;
}) {
	const [documents, setDocuments] = useState<Document[]>([]);
	const [corpus, setCorpus] = useState<CorpusStatus | null>(null);
	const [category, setCategory] = useState<"reference" | "history">("history");
	const [file, setFile] = useState<File | null>(null);
	const [fileKey, setFileKey] = useState(0);
	const [drag, setDrag] = useState(false);
	const fileRef = useRef<HTMLInputElement>(null);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const [revision, setRevision] = useState(0);

	const load = useCallback(async (signal: AbortSignal) => {
		const [documentsResponse, corpusResponse] = await Promise.all([
			fetch(`/api/projects/${projectId}/documents`, { cache: "no-store", signal }),
			fetch(`/api/projects/${projectId}/corpus`, { cache: "no-store", signal }),
		]);
		const documentsResult = (await documentsResponse.json()) as { documents?: Document[]; error?: string };
		if (!documentsResponse.ok) throw new Error(documentsResult.error ?? "无法读取资料列表。");
		const corpusResult = (await corpusResponse.json()) as CorpusStatus & { error?: string };
		return {
			documents: documentsResult.documents ?? [],
			corpus: corpusResult.error ? null : corpusResult,
		};
	}, [projectId]);

	useEffect(() => {
		const controller = new AbortController();
		setLoading(true);
		setError("");
		load(controller.signal)
			.then((result) => {
				setDocuments(result.documents);
				setCorpus(result.corpus);
			})
			.catch((cause: unknown) => {
				if (cause instanceof Error && cause.name === "AbortError") return;
				setError(cause instanceof Error ? cause.message : "无法读取资料列表。");
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false);
			});
		return () => controller.abort();
	}, [load, revision]);

	async function runAction(label: string, path: "corpus" | "references", body: Record<string, unknown>) {
		setBusy(true);
		setMessage("");
		setError("");
		try {
			const response = await fetch(`/api/projects/${projectId}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
			const result = (await response.json()) as { error?: string };
			if (!response.ok) throw new Error(result.error ?? "操作失败。");
			const fresh = await load(new AbortController().signal);
			setCorpus(fresh.corpus);
			setMessage("资料固定状态已更新。");
			onImported?.();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "操作失败。");
		} finally {
			setBusy(false);
		}
	}

	function pickFile(selected: File | null) {
		setError("");
		if (selected && selected.size > 32 * 1024 * 1024) {
			setFile(null);
			if (fileRef.current) fileRef.current.value = "";
			setError("单个文件不能超过 32 MB。");
			return;
		}
		setFile(selected);
	}

	async function upload(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!file) {
			setError("请先选择要导入的文件。");
			return;
		}
		setBusy(true);
		setMessage("");
		setError("");
		try {
			const payload = new FormData();
			payload.set("category", category);
			payload.set("file", file);
			const response = await fetch(`/api/projects/${projectId}/documents`, { method: "POST", body: payload });
			const result = (await response.json()) as { error?: string };
			if (!response.ok) throw new Error(result.error ?? "上传失败。");
			setFile(null);
			setFileKey((value) => value + 1);
			setRevision((value) => value + 1);
			setMessage("资料已保存到本机。");
			onImported?.();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "上传失败。");
		} finally {
			setBusy(false);
		}
	}

	const uploads = documents.filter((document) => !document.corpusRef);
	const kind = uploadKinds.find((item) => item.value === category) ?? uploadKinds[1];
	const ready = corpus?.ready ?? false;
	const pinned = corpus?.pinned ?? false;

	return (
		<section className="flex flex-col" aria-label="参考资料">
			<header className="mb-[18px] flex flex-wrap items-end justify-between gap-x-[18px] gap-y-2.5">
				<div>
					<h2 className="font-serif text-2xl leading-tight tracking-[0.01em] text-foreground">参考资料</h2>
					<p className="mt-1.5 text-[12.5px] text-muted-foreground">管理本项目的古籍语料与补充资料；固定后的古籍会用于构思与写作取材。</p>
				</div>
				<Badge variant="outline">参考资料准备</Badge>
			</header>

			<div className="flex flex-col gap-3.5">
				<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
					{loading ? (
						<div className="flex items-center gap-3.5">
							<Skeleton className="size-[42px] rounded-[10px]" />
							<div className="flex flex-1 flex-col gap-2">
								<Skeleton className="h-4 w-36" />
								<Skeleton className="h-5 w-64" />
							</div>
						</div>
					) : (
						<>
							<div className="flex flex-wrap items-center gap-3.5">
								<span className="grid size-[42px] shrink-0 place-items-center rounded-[10px] bg-primary/10 text-primary ring-1 ring-primary/25 ring-inset">
									<Library size={19} aria-hidden="true" />
								</span>
								<div className="min-w-[240px] flex-1">
									<strong className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-foreground">
										本机古籍语料
										{pinned ? (
											<Badge variant="success">
												<span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-current" />
												已固定到本项目
											</Badge>
										) : (
											<Badge variant="warning">未固定</Badge>
										)}
									</strong>
									{corpus && pinned && (
										<div className="mt-2 flex flex-wrap items-center gap-2">
											<span className="inline-flex h-[26px] items-center gap-1.5 rounded-[7px] bg-surface px-2.5 text-[11px] text-muted-foreground ring-1 ring-border ring-inset">
												已固定<b className="font-mono text-xs font-semibold text-foreground">{corpus.pinning?.books.length ?? 0}</b>部
											</span>
											<span className="inline-flex h-[26px] items-center gap-1.5 rounded-[7px] bg-surface px-2.5 text-[11px] text-muted-foreground ring-1 ring-border ring-inset">
												<b className="font-mono text-xs font-semibold text-foreground">{corpus.volumes}</b>卷
											</span>
											<span className="inline-flex h-[26px] items-center gap-1.5 rounded-[7px] bg-surface px-2.5 text-[11px] text-muted-foreground ring-1 ring-border ring-inset">
												人物索引
												{corpus.personsIndexed ? (
													<b className="font-mono text-xs font-semibold text-foreground">{corpus.personsRows.toLocaleString()}</b>
												) : (
													<b className="text-[11px] font-semibold text-warning">未建立</b>
												)}
												{corpus.personsIndexed && "条"}
											</span>
										</div>
									)}
									{corpus && pinned && corpus.scopeBooks.length > 0 && (
										<div className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
											<CheckCircle2 size={13} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />
											<span>
												与当前时间阶段重叠：
												<span className="text-foreground">
													{corpus.scopeBooks.slice(0, 6).map((book) => book.name).join("、")}
													{corpus.scopeBooks.length > 6 ? ` 等 ${corpus.scopeBooks.length} 部` : ""}
												</span>
											</span>
										</div>
									)}
									{!ready && (
										<p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
											请按 README 准备古籍数据包，再在终端执行 <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">npm run corpus:setup</code>。
										</p>
									)}
									{ready && !pinned && (
										<p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
											已建好 {corpus?.volumes} 卷古籍，但还没有绑定到本项目。固定后所有史料证据都从这批原文里校验。
										</p>
									)}
									{pinned && !corpus?.personsIndexed && (
										<p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
											史料人物索引尚未建立，请在终端执行 <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10.5px]">npm run corpus:persons</code>；固定后的古籍证据校验只读本机原文，不外发。
										</p>
									)}
								</div>
								{corpus && (
									<Button
										type="button"
										size="sm"
										variant={pinned ? "outline" : "default"}
										disabled={busy || !ready}
										onClick={() => runAction(pinned ? "重新固定语料" : "固定语料", "corpus", { action: "pin" })}
									>
										{busy ? <LoaderCircle size={13} className="animate-spin" /> : pinned ? <RefreshCw size={13} aria-hidden="true" /> : <Library size={13} aria-hidden="true" />}
										{pinned ? "重新固定到本项目" : "固定到本项目"}
									</Button>
								)}
							</div>
							{pinned && corpus?.pinning?.books.length ? (
								<div className="mt-3.5 flex flex-col gap-1.5">
									{corpus.pinning.books.map((book) => {
										const scopeBook = corpus.scopeBooks.find((item) => item.id === book.id);
										return (
											<div key={book.id} className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-xs">
												<span className="inline-flex h-5 shrink-0 items-center rounded-[4px] bg-primary/10 px-1.5 text-[10px] font-semibold tracking-[0.06em] text-primary">古籍</span>
												<span className="min-w-0 flex-1 truncate font-medium text-foreground">{book.name}</span>
												{scopeBook && <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">{scopeBook.volumes} 卷 · 时间重叠</span>}
											</div>
										);
									})}
								</div>
							) : null}
						</>
					)}
				</section>

				<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
					<SectionHead icon={<Upload size={14} aria-hidden="true" />} title="补充资料（本机上传）" hint="导入后仅当前作品可用" />
					<div className="mb-2.5 flex flex-wrap items-center gap-2.5">
						<span className="text-xs font-medium text-foreground">资料类型</span>
						<div role="group" aria-label="资料类型" className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-[3px]">
							{uploadKinds.map((item) => {
								const active = category === item.value;
								return (
									<button
										key={item.value}
										type="button"
										aria-pressed={active}
										onClick={() => setCategory(item.value)}
										className={cn(
											"inline-flex h-7 items-center rounded-md px-3 text-xs transition-colors",
											active ? "bg-primary font-semibold text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
										)}
									>
										{item.label}
									</button>
								);
							})}
						</div>
						<span className="ml-auto text-[11px] text-muted-foreground">{kind.hint}</span>
					</div>

					<form className="flex flex-col gap-2.5" onSubmit={upload}>
						<label
							onDragOver={(event) => {
								event.preventDefault();
								setDrag(true);
							}}
							onDragLeave={() => setDrag(false)}
							onDrop={(event) => {
								event.preventDefault();
								setDrag(false);
								pickFile(event.dataTransfer.files?.[0] ?? null);
							}}
							className={cn(
								"flex cursor-pointer flex-col items-center justify-center gap-[7px] rounded-[10px] border-[1.5px] border-dashed px-4 py-[18px] text-center transition-[border-color,background]",
								drag ? "border-primary bg-primary/10" : "border-[var(--line-strong)] bg-card/60 hover:border-primary hover:bg-primary/5",
							)}
						>
							<span className="grid size-[38px] place-items-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/25 ring-inset">
								<Upload size={16} aria-hidden="true" />
							</span>
							<strong className="text-[12.5px] font-semibold text-foreground">
								拖拽文件到此处，或 <em className="font-normal text-primary underline underline-offset-[3px]">点击选择文件</em>
							</strong>
							<span className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
								<FmtChip>TXT</FmtChip><FmtChip>Markdown</FmtChip><FmtChip>MOBI</FmtChip>
								<span>未加密 · 单个文件不超过 32 MB</span>
							</span>
							<input
								key={fileKey}
								ref={fileRef}
								type="file"
								accept=".txt,.md,.mobi"
								className="sr-only"
								onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
							/>
						</label>

						{file && (
							<div className="flex items-center gap-2.5 rounded-[9px] border border-border bg-surface px-3 py-2.5 shadow-xs">
								<span className="grid size-[30px] shrink-0 place-items-center rounded-[7px] bg-[color-mix(in_oklab,var(--copper)_16%,var(--surface))] text-[var(--copper)]">
									<FileText size={14} aria-hidden="true" />
								</span>
								<span className="flex min-w-0 flex-1 flex-col">
									<strong className="truncate text-xs font-semibold text-foreground">{file.name}</strong>
									<small className="font-mono text-[10.5px] text-muted-foreground/80">{fmtBytes(file.size)} · 待导入</small>
								</span>
								<button
									type="button"
									aria-label="移除已选文件"
									title="移除已选文件"
									onClick={() => {
										setFile(null);
										setFileKey((value) => value + 1);
									}}
									className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
								>
									<X size={14} aria-hidden="true" />
								</button>
							</div>
						)}

						<div className="flex flex-wrap items-center gap-2">
							<Button type="submit" disabled={busy}>
								{busy ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} aria-hidden="true" />}
								{busy ? "保存中…" : "导入资料"}
							</Button>
							<Button asChild variant="ghost" size="sm" className="text-muted-foreground">
								<Link href={`/projects/${projectId}/setup/proposals`}>去故事构思中选择参考小说风格 →</Link>
							</Button>
						</div>
					</form>
				</section>

				{message && <p role="status" className="text-[11.5px] text-success">{message}</p>}
				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
					<SectionHead icon={<Folder size={14} aria-hidden="true" />} title="已上传资料" hint={loading ? undefined : `${uploads.length} 份`} />
					{loading ? (
						<Skeleton className="h-8 rounded-lg" />
					) : uploads.length === 0 ? (
						<p className="text-[12px] text-muted-foreground">尚未上传补充资料。</p>
					) : (
						<ul className="flex flex-col gap-1.5">
							{uploads.map((document) => (
								<li className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-xs" key={document.id}>
									<span
										className={cn(
											"inline-flex h-5 shrink-0 items-center rounded-[4px] px-1.5 text-[10px] font-semibold tracking-[0.06em]",
											document.category === "reference"
												? "bg-[color-mix(in_oklab,var(--copper)_16%,var(--surface))] text-[var(--copper)]"
												: "bg-primary/10 text-primary",
										)}
									>
										{document.category === "reference" ? "参考" : "史料"}
									</span>
									<span className="min-w-0 flex-1 truncate font-medium text-foreground">{document.title}</span>
								</li>
							))}
						</ul>
					)}
				</section>
			</div>
		</section>
	);
}
