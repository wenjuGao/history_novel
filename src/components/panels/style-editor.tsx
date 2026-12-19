"use client"

import { useEffect, useState } from "react"
import { FileText, Sparkles, Undo2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import type { StyleChoice } from "@/lib/reference-spec"

type Option = { source: string; title: string }

function FmtChip({ children }: { children: string }) {
	return (
		<span className="inline-flex h-[19px] items-center rounded-[4px] bg-surface px-1.5 font-mono text-[9.5px] tracking-[0.04em] text-muted-foreground ring-1 ring-border ring-inset">
			{children}
		</span>
	)
}

export function StyleEditor({ projectId, onDirty }: { projectId: string; onDirty: (dirty: boolean) => void }) {
	const url = "/api/projects/" + projectId + "/references"
	const [options, setOptions] = useState<Option[]>([])
	const [value, setValue] = useState<StyleChoice>()
	const [saved, setSaved] = useState<StyleChoice>()
	const [busy, setBusy] = useState(false)
	const [drag, setDrag] = useState(false)
	const [feedback, setFeedback] = useState("")
	const dirty = JSON.stringify(value) !== JSON.stringify(saved)
	useEffect(() => {
		onDirty(dirty || busy)
	}, [dirty, busy, onDirty])
	useEffect(() => {
		const controller = new AbortController()
		fetch(url, { signal: controller.signal })
			.then(async (r) => {
				if (!r.ok) throw new Error()
				const data = await r.json()
				setOptions([
					...data.registered
						.filter((s: { spec: unknown }) => s.spec)
						.map((s: { key: string; name: string }) => ({ source: s.key, title: s.name })),
					...data.uploads.map((s: { id: string; title: string }) => ({ source: "upload:" + s.id, title: s.title })),
				])
				setValue(data.style)
				setSaved(data.style)
			})
			.catch(() => {
				if (!controller.signal.aborted) setFeedback("暂时无法载入参考小说，仍可直接构思。")
			})
		return () => controller.abort()
	}, [url])
	async function change(source?: string, file?: File) {
		if (!value) return
		setBusy(true)
		setFeedback("")
		try {
			if (file) {
				const form = new FormData()
				form.set("file", file)
				form.set("category", "reference")
				const upload = await fetch("/api/projects/" + projectId + "/documents", { method: "POST", body: form })
				const result = await upload.json()
				if (!upload.ok) throw new Error(result.error)
				const option = { source: "upload:" + result.documentId, title: result.title }
				setOptions((current) => [option, ...current])
				source = option.source
			}
			const response =
				source === undefined
					? await fetch(url, {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ action: "style", ...value }),
						})
					: await fetch(url + "?source=" + encodeURIComponent(source))
			const data = await response.json()
			if (!response.ok) throw new Error(data.error)
			if (source === undefined) {
				setValue(data.style)
				setSaved(data.style)
				setFeedback("已应用到后续构思和新章纲。已有章纲沿用原风格。")
			} else setValue({ ...data, revision: value.revision })
		} catch (e) {
			setFeedback(e instanceof Error ? e.message : "风格处理失败")
		} finally {
			setBusy(false)
		}
	}
	const selectedTitle = value?.source
		? options.find((option) => option.source === value.source)?.title ?? value.source.replace(/^upload:/, "")
		: ""

	return (
		<fieldset disabled={busy || !value} className="flex flex-col gap-3">
			<div className="flex flex-col gap-3 rounded-[10px] border border-border bg-surface p-3.5 px-4">
				<div className="flex flex-wrap items-end gap-2.5">
					<label className="flex min-w-[220px] flex-1 flex-col gap-1.5">
						<span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
							参考小说 <small className="font-normal text-muted-foreground/80">可选 · 借鉴其语言风格与章节节奏</small>
						</span>
						<select
							aria-label="参考小说"
							className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
							value={value?.source ?? ""}
							onChange={(e) => void change(e.target.value)}
						>
							<option value="">不使用参考小说</option>
							{options.map((o) => (
								<option key={o.source} value={o.source}>
									{o.title}
								</option>
							))}
						</select>
					</label>
					<Button type="button" variant="outline" size="sm" className="h-[34px]" disabled={!dirty || busy} onClick={() => value && void change()}>
						<Sparkles size={13} aria-hidden="true" />{value?.source ? "应用风格提示" : "取消参考风格"}
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="h-[34px] text-muted-foreground"
						disabled={!dirty || busy}
						onClick={() => {
							setValue(saved)
							setFeedback("")
						}}
					>
						<Undo2 size={13} aria-hidden="true" />撤销修改
					</Button>
				</div>

				<label
					onDragOver={(event) => {
						event.preventDefault()
						setDrag(true)
					}}
					onDragLeave={() => setDrag(false)}
					onDrop={(event) => {
						event.preventDefault()
						setDrag(false)
						const file = event.dataTransfer.files?.[0]
						if (file) void change(undefined, file)
					}}
					className={cn(
						"flex cursor-pointer items-center gap-3 rounded-[10px] border-[1.5px] border-dashed px-3.5 py-3 text-left transition-[border-color,background]",
						drag ? "border-primary bg-primary/10" : "border-[var(--line-strong)] bg-card/60 hover:border-primary hover:bg-primary/5",
					)}
				>
					<span className="grid size-[34px] shrink-0 place-items-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/25 ring-inset">
						<Upload size={15} aria-hidden="true" />
					</span>
					<span className="flex min-w-0 flex-col gap-0.5">
						<strong className="text-[12.5px] font-semibold text-foreground">
							上传参考小说：拖拽文件到此处，或 <em className="font-normal text-primary underline underline-offset-[3px]">点击选择文件</em>
						</strong>
						<span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
							<FmtChip>TXT</FmtChip><FmtChip>Markdown</FmtChip><FmtChip>MOBI</FmtChip>
							<span>未加密 · 不超过 32 MB · 仅提取风格，不复制原文</span>
						</span>
					</span>
					<input
						type="file"
						className="sr-only"
						accept=".txt,.md,.mobi"
						onChange={(event) => {
							const file = event.target.files?.[0]
							event.target.value = ""
							if (file) void change(undefined, file)
						}}
					/>
				</label>

				{value?.source && (
					<div className="flex items-center gap-2.5 rounded-[9px] border border-border bg-surface px-3 py-2.5 shadow-xs">
						<span className="grid size-[30px] shrink-0 place-items-center rounded-[7px] bg-[color-mix(in_oklab,var(--copper)_16%,var(--surface))] text-[var(--copper)]">
							<FileText size={14} aria-hidden="true" />
						</span>
						<span className="flex min-w-0 flex-1 flex-col">
							<strong className="truncate text-xs font-semibold text-foreground">{selectedTitle}</strong>
							<small className="font-mono text-[10.5px] text-muted-foreground/80">
								{value.source.startsWith("upload:") ? "已提取语言风格与章节节奏" : "本机登记的抽象写作规格"} · 仅使用下方提示，不发送小说原文
							</small>
						</span>
						<button
							type="button"
							aria-label="不使用参考小说"
							title="不使用参考小说"
							onClick={() => void change("")}
							className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
						>
							×
						</button>
					</div>
				)}

				{value?.source && (
					<div className="grid gap-3 md:grid-cols-2">
						{(["language", "structure"] as const).map((k) => (
							<label key={k} className="flex flex-col gap-1.5">
								<span className="flex items-center justify-between gap-2 text-xs font-medium text-foreground">
									{k === "language" ? "语言风格提示" : "章节设计提示"}
									<small className="font-mono text-[10.5px] font-normal text-muted-foreground/80">{value[k].length} / 8000</small>
								</span>
								<Textarea
									className="min-h-[78px] text-[13px] leading-relaxed"
									maxLength={8000}
									value={value[k]}
									onChange={(e) => setValue({ ...value, [k]: e.target.value })}
								/>
							</label>
						))}
					</div>
				)}
			</div>
			{(busy || feedback || !value) && (
				<p role="status" className="text-[11.5px] text-muted-foreground">
					{busy ? "正在处理…" : feedback || "正在读取参考资料…"}
				</p>
			)}
		</fieldset>
	)
}
