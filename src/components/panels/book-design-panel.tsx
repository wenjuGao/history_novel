"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { BookDesign, CoverRound } from "@/lib/book-design";

type Action =
	| { action: "generateTitles" | "generateCover"; prompt: string; title: string; allowExternalTransfer: boolean }
	| { action: "chooseTitle"; roundId: number; title: string }
	| { action: "chooseCover"; roundId: number };

export function BookDesignPanel({ projectId, mode, initialDesign }: {
	projectId: string;
	mode: "title" | "cover";
	initialDesign: BookDesign;
}) {
	const router = useRouter();
	const endpoint = `/api/projects/${projectId}/book-design`;
	const setup = `/projects/${projectId}/setup`;
	const forTitle = mode === "title";
	const [design, setDesign] = useState(initialDesign);
	const [prompt, setPrompt] = useState("");
	const [consent, setConsent] = useState(false);
	const [pending, setPending] = useState<Action["action"] | null>(null);
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
	const [preview, setPreview] = useState<CoverRound | null>(null);
	const input = useRef<HTMLTextAreaElement>(null);
	const selectedCover = design.coverRounds.find(round => round.id === design.coverId);
	const roundCount = forTitle ? design.titleRounds.length : design.coverRounds.length;
	const blocked = forTitle && !design.canGenerateTitles;
	const generating = pending === "generateTitles" || pending === "generateCover";
	const imageUrl = (id: number) => `${endpoint}?cover=${id}`;

	async function act(body: Action) {
		if (pending) return;
		setPending(body.action);
		setError("");
		setMessage("");
		try {
			const response = await fetch(endpoint, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
			if (response.status === 409) {
				const latest = await fetch(endpoint, { cache: "no-store" });
				if (latest.ok) setDesign(await latest.json() as BookDesign);
				router.refresh();
			}
			if (!response.ok) {
				const result = await response.json().catch(() => null);
				throw new Error(result?.error ?? "请求失败，请重试。");
			}
			setDesign(await response.json() as BookDesign);
			if (body.action === "chooseTitle" || body.action === "chooseCover") {
				setMessage(body.action === "chooseTitle" ? "正式书名已更新。" : "正式封面已更新。");
				router.refresh();
			} else {
				setMessage(forTitle ? "本轮书名已生成。" : "本轮封面已生成。");
			}
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "请求失败，请重试。");
		} finally {
			setPending(null);
		}
	}

	function generate(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		void act({ action: forTitle ? "generateTitles" : "generateCover", prompt, title: design.title, allowExternalTransfer: consent });
	}

	function reusePrompt(value: string) {
		setPrompt(value);
		input.current?.focus();
	}

	return (
		<main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
			<header className="flex flex-wrap items-end justify-between gap-3 border-b pb-4">
				<div className="min-w-0 space-y-1.5">
					<h2 className="font-serif text-2xl text-primary">{forTitle ? "重新拟定书名" : "书籍封面设计"}</h2>
					<p className="break-words text-sm text-muted-foreground">当前书名《{design.title}》</p>
				</div>
				<Link className="text-sm text-primary underline-offset-4 hover:underline" href={`${setup}/${forTitle ? "cover" : "title"}`}>
					{forTitle ? "前往封面设计" : "重新拟定书名"}
				</Link>
			</header>

			{!forTitle && selectedCover && (
				<section className="flex flex-wrap items-start gap-4 rounded-lg border bg-surface p-4" aria-label="当前封面">
					<button type="button" onClick={() => setPreview(selectedCover)} aria-label="预览当前封面" className="shrink-0 overflow-hidden rounded-sm border">
						<Image src={imageUrl(selectedCover.id)} alt={`《${selectedCover.title}》封面`} width={96} height={144} unoptimized />
					</button>
					<div className="min-w-0 flex-1 space-y-2">
						<h3 className="font-medium">当前封面</h3>
						<p className="break-words text-sm text-muted-foreground">生成时书名《{selectedCover.title}》</p>
						{selectedCover.title !== design.title && (
							<p role="status" className="text-sm text-foreground">书名已修改，当前封面可能仍显示旧书名。可使用新书名重新生成并替换。</p>
						)}
					</div>
				</section>
			)}

			{blocked ? (
				<Alert><AlertDescription><p>请先在<Link className="underline underline-offset-4" href={`${setup}/proposals`}>故事构思</Link>选定方向，再到<Link className="underline underline-offset-4" href={`${setup}/outline`}>章节规划</Link>保存章节目录，即可生成候选书名。</p></AlertDescription></Alert>
			) : (
				<form onSubmit={generate} className="flex flex-col gap-3 rounded-lg border bg-surface p-4 sm:p-5">
					<Label htmlFor="book-design-prompt">{forTitle ? "书名提示（选填）" : "封面提示（选填）"}</Label>
					<Textarea ref={input} id="book-design-prompt" rows={3} maxLength={1000} value={prompt}
						onChange={event => setPrompt(event.target.value)}
						placeholder={forTitle ? "留空即可根据故事和章节拟名，也可以填写偏好，如“更有悬疑感”。" : "留空即可根据书名和已有故事内容设计，也可以指定画风、配色或构图。"} />
					<Label htmlFor="book-design-consent" className="items-start text-xs leading-relaxed text-muted-foreground">
						<Checkbox id="book-design-consent" checked={consent} onCheckedChange={checked => setConsent(checked === true)} />
						{forTitle ? "同意将当前书名、构思与章纲摘要、选取的正文片段、本次提示和最近的书名生成记录发送至百炼。" : "同意将书名发送至百炼生成封面。填写提示时一并发送提示，留空时一并发送已有的构思与章纲摘要。"}
					</Label>
					<Button type="submit" className="self-start" disabled={Boolean(pending) || !consent}>
						{generating && <LoaderCircle className="animate-spin" aria-hidden="true" />}
						{generating ? "正在生成…" : roundCount ? "生成下一轮" : forTitle ? "生成候选书名" : "生成封面"}
					</Button>
				</form>
			)}
			{error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
			{message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}

			{roundCount > 0 && (
				<section className="space-y-3" aria-label="生成记录">
					<h3 className="font-serif text-lg">生成记录</h3>
					{forTitle ? (
						<ol className="space-y-3">
							{design.titleRounds.map((round, index) => (
								<li key={round.id} className="space-y-3 rounded-lg border bg-surface p-4">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<h4 className="font-medium">第 {roundCount - index} 轮</h4>
										{!blocked && round.prompt && <Button type="button" size="sm" variant="ghost" onClick={() => reusePrompt(round.prompt)}>沿用提示</Button>}
									</div>
									<p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{round.prompt || "根据作品内容生成"}</p>
									<ul className="grid gap-2 sm:grid-cols-2">
										{round.candidates.map(title => (
											<li key={title} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border p-2.5">
												<span className="min-w-0 break-words font-serif">《{title}》</span>
												{title === design.title ? <span className="inline-flex items-center gap-1 text-xs text-primary"><Check size={14} />当前书名</span>
													: <Button type="button" size="sm" variant="outline" disabled={Boolean(pending)} aria-label={`采用书名《${title}》`}
														onClick={() => void act({ action: "chooseTitle", roundId: round.id, title })}>采用书名</Button>}
											</li>
										))}
									</ul>
								</li>
							))}
						</ol>
					) : (
						<ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
							{design.coverRounds.map((round, index) => (
								<li key={round.id} className="flex min-w-0 flex-col gap-3 rounded-lg border bg-surface p-3">
									<button type="button" onClick={() => setPreview(round)} aria-label={`预览第 ${roundCount - index} 轮封面`}
										className="overflow-hidden rounded-md border bg-muted">
										<Image src={imageUrl(round.id)} alt={`《${round.title}》候选封面`} width={1024} height={1536} unoptimized className="mx-auto aspect-[2/3] max-h-80 w-full object-contain" />
									</button>
									<h4 className="break-words text-sm font-medium">第 {roundCount - index} 轮 · 《{round.title}》</h4>
									<p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{round.prompt || "根据作品内容生成"}</p>
									<div className="mt-auto flex flex-wrap items-center justify-between gap-2">
										{round.prompt && <Button type="button" variant="ghost" size="sm" onClick={() => reusePrompt(round.prompt)}>沿用提示</Button>}
										{round.id === design.coverId ? <span className="inline-flex items-center gap-1 text-xs text-primary"><Check size={14} />当前封面</span>
											: <Button type="button" variant="outline" size="sm" disabled={Boolean(pending)}
												onClick={() => void act({ action: "chooseCover", roundId: round.id })}>设为封面</Button>}
									</div>
								</li>
							))}
						</ol>
					)}
				</section>
			)}

			<Dialog open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null); }}>
				{preview && (
					<DialogContent className="max-h-[95vh] overflow-y-auto">
						<DialogHeader>
							<DialogTitle>《{preview.title}》封面预览</DialogTitle>
							<DialogDescription>{preview.prompt || "根据作品内容生成"}</DialogDescription>
						</DialogHeader>
						<Image src={imageUrl(preview.id)} alt={`《${preview.title}》封面`} width={1024} height={1536} unoptimized className="mx-auto max-h-[70vh] w-auto object-contain" />
					</DialogContent>
				)}
			</Dialog>
		</main>
	);
}
