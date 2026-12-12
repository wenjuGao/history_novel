"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { LoaderCircle, PencilLine, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useStory, type ChapterDraft } from "@/components/story-provider";
import { rewriteInstructionLimit, rewriteSelectionLimit, savedSelectionOffsets, type ChapterSelection } from "@/lib/chapter-selection";

const iconSize = 36;
type Position = { left: number; top: number };

function selectionRects(textarea: HTMLTextAreaElement) {
	const style = getComputedStyle(textarea);
	const bounds = textarea.getBoundingClientRect();
	// A textarea does not expose a DOM Range. Mirror its wrapping to locate the selected lines.
	const mirror = document.createElement("div");
	Object.assign(mirror.style, {
		position: "fixed",
		visibility: "hidden",
		pointerEvents: "none",
		left: `${bounds.left + textarea.clientLeft - textarea.scrollLeft}px`,
		top: `${bounds.top + textarea.clientTop - textarea.scrollTop}px`,
		boxSizing: "border-box",
		width: `${textarea.clientWidth}px`,
		font: style.font,
		lineHeight: style.lineHeight,
		letterSpacing: style.letterSpacing,
		wordSpacing: style.wordSpacing,
		textIndent: style.textIndent,
		tabSize: style.tabSize,
		padding: style.padding,
		whiteSpace: style.whiteSpace,
		overflowWrap: style.overflowWrap,
		wordBreak: style.wordBreak,
	});
	const text = document.createTextNode(textarea.value);
	mirror.append(text);
	document.body.append(mirror);
	try {
		const range = document.createRange();
		range.setStart(text, textarea.selectionStart);
		range.setEnd(text, textarea.selectionEnd);
		return Array.from(range.getClientRects());
	} finally {
		mirror.remove();
	}
}

function hasSelection(textarea: HTMLTextAreaElement) {
	return Boolean(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd).trim());
}

export function ChapterSelectionEditor({ draft, value, fontSize, onChange, onSaved }: {
	draft: ChapterDraft;
	value: string;
	fontSize: string;
	onChange: (value: string) => void;
	onSaved: () => void;
}) {
	const story = useStory();
	const chapter = story.plan?.chapters.find((item) => item.id === draft.chapterId);
	const editor = useRef<HTMLTextAreaElement>(null);
	const menuButton = useRef<HTMLButtonElement>(null);
	const [icon, setIcon] = useState<Position | null>(null);
	const [menu, setMenu] = useState<Position | null>(null);
	const [selection, setSelection] = useState<ChapterSelection | null>(null);
	const [fragment, setFragment] = useState("");
	const [instruction, setInstruction] = useState("");
	const [notice, setNotice] = useState("");
	const [error, setError] = useState("");
	const [pending, setPending] = useState<"generate" | "save" | null>(null);
	const blocked = story.busy || story.queueRunning || story.hasRunningChapter;

	useEffect(() => {
		if (!menu) return;
		menuButton.current?.focus();
		function dismiss(event: PointerEvent) {
			if (event.target !== menuButton.current) setMenu(null);
		}
		document.addEventListener("pointerdown", dismiss);
		return () => document.removeEventListener("pointerdown", dismiss);
	}, [menu]);

	function positionIcon(textarea: HTMLTextAreaElement) {
		if (blocked || !hasSelection(textarea)) {
			setIcon(null);
			return;
		}
		const bounds = textarea.getBoundingClientRect();
		const last = selectionRects(textarea).at(-1);
		if (!last || last.bottom < bounds.top || last.bottom > bounds.bottom) {
			setIcon(null);
			return;
		}
		setIcon({
			left: Math.max(0, Math.min(last.right - bounds.left + 4, bounds.width - iconSize)),
			top: Math.max(0, Math.min(last.bottom - bounds.top + 4, bounds.height - iconSize)),
		});
	}

	function openContextMenu(event: MouseEvent<HTMLTextAreaElement>) {
		const textarea = event.currentTarget;
		if (blocked || !hasSelection(textarea)) return;
		const bounds = textarea.getBoundingClientRect();
		const inSelection = selectionRects(textarea).some((rect) =>
			event.clientX >= rect.left - 2 && event.clientX <= rect.right + 2 &&
			event.clientY >= rect.top - 2 && event.clientY <= rect.bottom + 2);
		if (event.button !== 0 && !inSelection) return;
		event.preventDefault();
		setIcon(null);
		setMenu({
			left: Math.max(0, Math.min(event.clientX - bounds.left, bounds.width - 130)),
			top: Math.max(0, Math.min(event.clientY - bounds.top, bounds.height - 40)),
		});
	}

	function openRewrite() {
		const textarea = editor.current;
		setMenu(null);
		if (blocked || !textarea || !hasSelection(textarea)) return;
		if (textarea.value !== draft.content.replace(/\r\n?/g, "\n")) {
			setNotice("请先保存正文中已有的修改，再选择要改写的片段。");
			return;
		}
		const { start, end } = savedSelectionOffsets(draft.content, textarea.selectionStart, textarea.selectionEnd);
		const original = draft.content.slice(start, end);
		setIcon(null);
		setNotice("");
		setError("");
		setFragment(original);
		setInstruction("");
		setSelection({ start, end, original, inputHash: draft.inputHash, updatedAt: draft.updatedAt });
	}

	function closeRewrite() {
		setSelection(null);
	}

	async function generate() {
		if (!selection || pending || blocked) return;
		setPending("generate");
		setError("");
		try {
			const sent = await story.changeChapterSelection(draft.chapterId, selection, { action: "rewrite-selection", fragment, instruction });
			if (sent.ok && typeof sent.result?.replacement === "string") setFragment(sent.result.replacement);
			else setError(sent.error || "模型没有返回改写片段。");
		} finally {
			setPending(null);
		}
	}

	async function save() {
		if (!selection || pending || blocked) return;
		setPending("save");
		setError("");
		try {
			const sent = await story.changeChapterSelection(draft.chapterId, selection, { action: "replace-selection", replacement: fragment });
			if (!sent.ok) {
				setError(sent.error);
				return;
			}
			onSaved();
			closeRewrite();
		} finally {
			setPending(null);
		}
	}

	const aiBlocked = !story.approvalMatches || story.dirty || story.evidenceIssues.length > 0 || Boolean(story.data?.proposalIssue);
	const longSelection = (selection?.original.length ?? 0) > rewriteSelectionLimit || fragment.length > rewriteSelectionLimit;

	return (
		<>
			<div className="relative">
				<Textarea
					ref={editor}
					aria-label={`${chapter?.title ?? "本章"} 草稿`}
					className="min-h-[30rem] whitespace-pre-wrap font-serif text-foreground"
					style={{ fontSize, lineHeight: 1.9 }}
					maxLength={100000}
					value={value}
					readOnly={story.busy}
					onChange={(event) => { setNotice(""); onChange(event.target.value); }}
					onSelect={(event) => positionIcon(event.currentTarget)}
					onPointerUp={(event) => positionIcon(event.currentTarget)}
					onScroll={(event) => positionIcon(event.currentTarget)}
					onPointerDown={() => { setIcon(null); setMenu(null); }}
					onContextMenu={openContextMenu}
				/>
				{icon && !menu && !blocked && (
					<Button type="button" size="icon" className="absolute z-10 shadow-sm" style={icon} title="改写选区" aria-label="改写选区" aria-haspopup="dialog" onClick={openRewrite}>
						<PencilLine aria-hidden="true" />
					</Button>
				)}
				{menu && !blocked && (
					<div role="menu" aria-label="选区操作" className="absolute z-10 rounded-md border bg-popover p-1 text-popover-foreground shadow-md" style={menu}>
						<Button
							ref={menuButton}
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							aria-haspopup="dialog"
							onBlur={() => setMenu(null)}
							onKeyDown={(event) => {
								if (event.key === "Escape") { setMenu(null); editor.current?.focus(); }
							}}
							onClick={openRewrite}
						>
							<PencilLine aria-hidden="true" /> 改写选区
						</Button>
					</div>
				)}
			</div>
			{notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
			<Dialog open={selection !== null} onOpenChange={(open) => { if (!open && !pending) closeRewrite(); }}>
				<DialogContent
					className="max-h-[85dvh] overflow-y-auto sm:max-w-xl"
					showCloseButton={!pending}
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						const textarea = editor.current;
						if (textarea) {
							textarea.focus();
							textarea.setSelectionRange(textarea.selectionEnd, textarea.selectionEnd);
							setIcon(null);
						}
					}}
				>
					<DialogHeader>
						<DialogTitle>改写选区</DialogTitle>
						<DialogDescription>{chapter?.title ?? "本章"} · 保存后替换正文中的原选区。</DialogDescription>
					</DialogHeader>
					<div className="grid gap-2">
						<Label htmlFor="chapter-selection-fragment">选区内容</Label>
						<Textarea id="chapter-selection-fragment" rows={5} className="field-sizing-fixed resize-y" maxLength={100000} value={fragment} disabled={pending !== null} onChange={(event) => setFragment(event.target.value)} />
						<Label htmlFor="chapter-selection-instruction">AI 改写要求</Label>
						<Textarea id="chapter-selection-instruction" rows={2} className="field-sizing-fixed resize-y" maxLength={rewriteInstructionLimit} value={instruction} disabled={pending !== null} onChange={(event) => setInstruction(event.target.value)} placeholder="例如：缩短对白，保留现有线索。" />
						<details className="text-sm text-muted-foreground">
							<summary className="cursor-pointer">查看 AI 改写约束</summary>
							<dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 wrap-break-word">
								<dt>全局约束</dt><dd>当前方案的剧情提案、人物设定、写作规格和史实边界。</dd>
								<dt>本章约束</dt><dd>视角{chapter?.pov ? `为「${chapter.pov}」` : "沿用章纲"}，承接本章情节、史料、伏笔和选区前后文。</dd>
								<dt>作者要求</dt><dd className="whitespace-pre-wrap">{instruction.trim() || "未填写"}</dd>
							</dl>
						</details>
						{aiBlocked && <p className="text-sm text-muted-foreground">确认当前故事方案、史料与资料外发后即可使用 AI。</p>}
						{longSelection && <p className="text-sm text-muted-foreground">AI 改写限 {rewriteSelectionLimit.toLocaleString()} 字符，可直接手动编辑。</p>}
						{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
					</div>
					<DialogFooter>
						<Button type="button" variant="outline" disabled={blocked || Boolean(pending) || aiBlocked || longSelection || !fragment.trim()} onClick={() => void generate()}>
							{pending === "generate" ? <LoaderCircle className="animate-spin" /> : <Wand2 />} {pending === "generate" ? "正在生成…" : "AI 重新生成"}
						</Button>
						<Button type="button" variant="ghost" disabled={Boolean(pending)} onClick={closeRewrite}>取消</Button>
						<Button type="button" disabled={blocked || Boolean(pending)} onClick={() => void save()}>{pending === "save" ? "正在保存…" : "保存并替换选区"}</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
