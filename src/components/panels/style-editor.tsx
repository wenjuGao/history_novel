"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import type { StyleChoice } from "@/lib/reference-spec"

type Option = { source: string; title: string }
export function StyleEditor({ projectId, onDirty }: { projectId: string; onDirty: (dirty: boolean) => void }) {
	const url = "/api/projects/" + projectId + "/references"
	const [options, setOptions] = useState<Option[]>([])
	const [value, setValue] = useState<StyleChoice>()
	const [saved, setSaved] = useState<StyleChoice>()
	const [busy, setBusy] = useState(false)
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
	return (
		<fieldset disabled={busy || !value} className="grid gap-2 text-sm">
			<div className="flex flex-wrap items-center gap-3">
				<label>
					参考小说（可选）{" "}
					<select
						aria-label="参考小说"
						className="max-w-full rounded border bg-background p-2"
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
				<label className="cursor-pointer text-xs underline focus-within:ring">
					上传参考小说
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
				<span className="text-xs text-muted-foreground">{busy ? "正在处理…" : !value ? (feedback || "正在读取参考资料…") : "TXT、Markdown 或未加密 MOBI，最多 32 MB"}</span>
			</div>
			{value?.source && (
				<>
					<p className="text-xs text-muted-foreground">
						{value.source.startsWith("upload:") ? "根据前 15 万字的句长、对话和分章统计生成建议。" : "从本机登记的抽象写作规格中提取。"}
						仅使用下列提示，不发送小说原文。
					</p>
					<div className="grid gap-3 md:grid-cols-2">
						{(["language", "structure"] as const).map((k) => (
							<label key={k} className="grid gap-1">
								{k === "language" ? "语言风格提示" : "章节设计提示"}
								<Textarea className="min-h-36" maxLength={8000} value={value[k]} onChange={(e) => setValue({ ...value, [k]: e.target.value })} />
							</label>
						))}
					</div>
				</>
			)}
			{dirty && (
				<div className="flex gap-2">
					<Button size="sm" onClick={() => void change()}>
						{value?.source ? "应用风格提示" : "取消参考风格"}
					</Button>
					<Button
						size="sm"
						variant="ghost"
						onClick={() => {
							setValue(saved)
							setFeedback("")
						}}
					>
						撤销修改
					</Button>
				</div>
			)}
			{value && feedback && (
				<p role="status" className="text-xs">
					{feedback}
				</p>
			)}
		</fieldset>
	)
}
