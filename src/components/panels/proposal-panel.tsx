"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Eye, LoaderCircle, Save, Sparkles, Wand2, X } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useStory } from "@/components/story-provider";
import { StyleEditor } from "@/components/panels/style-editor";
import { StoryArcPage } from "@/components/panels/story-arc-panel";
import { useProject } from "@/components/project-workspace";

type Source = "local" | "model" | "manual";
type YearWindow = { startYear: number; endYear: number } | null;
export type Proposal = {
	slot: number;
	revision: number;
	inputHash: string;
	stale?: boolean;
	title: string;
	viewpoint: string;
	mainLine: string;
	synopsis: string;
	conflicts: string[];
	fiction: string[];
	evidence: string[];
	source: Source;
	status: "draft" | "selected" | "superseded";
	modelRequestId: string | null;
	specVersion: number | null;
	brief: string;
	updatedAt: string;
};
type Draft = { title: string; viewpoint: string; mainLine: string; synopsis: string; conflicts: string; fiction: string; evidence: string[] };
type State = {
	suggestions: Proposal[];
	blocked: string | null;
	inputHash: string | null;
	evidence: Array<{ id: string; title: string; start: number; end: number }>;
	/** 本段区间（REQ-067）：null 表示不限，提案用全部已采用事件。 */
	window: YearWindow;
	brief: string;
	bounds: { startYear: number; endYear: number } | null;
	totalEvents: number;
	arcVersion: number | null;
	completed: boolean;
	proposals: Proposal[];
	selected: Proposal | null;
	history: Array<{ slot: number; revisions: Proposal[] }>;
	model: string | null;
	billingMode: string;
	configured: boolean;
	estimate: { inputTokenAllowance: number; maxOutputTokens: number; tokenAllowance: number; ceilingCny: number | null } | null;
	specVersion: number | null;
};
type Preview = { prompt: { system: string; user: Record<string, unknown> }; estimate: State["estimate"] };
/** 本段表单：年份留空即不限区间。 */
type SegmentForm = { start: string; end: string; brief: string };

const sourceLabels: Record<Source, string> = { local: "本地拼装", model: "模型生成", manual: "人工改写" };
const briefCap = 2000;

function segmentPayload(form: SegmentForm, completed: boolean): Record<string, unknown> {
	const year = (value: string) => {
		const trimmed = value.trim();
		if (!trimmed) return null;
		return Number(trimmed);
	};
	// 完结作品只回传录入内容：不带动作键就不会触发服务端的区间锁定。
	return completed ? { brief: form.brief } : { startYear: year(form.start), endYear: year(form.end), brief: form.brief };
}

function toDraft(proposal: Proposal): Draft {
	return {
		title: proposal.title,
		viewpoint: proposal.viewpoint,
		mainLine: proposal.mainLine,
		synopsis: proposal.synopsis,
		conflicts: proposal.conflicts.join("\n"),
		fiction: proposal.fiction.join("\n"),
		evidence: proposal.evidence,
	};
}

function fromDraft(draft: Draft) {
	const lines = (value: string) =>
		value
			.split("\n")
			.map((item) => item.trim())
			.filter(Boolean);
	return {
		title: draft.title.trim(),
		viewpoint: draft.viewpoint.trim(),
		mainLine: draft.mainLine.trim(),
		synopsis: draft.synopsis.trim(),
		conflicts: lines(draft.conflicts),
		fiction: lines(draft.fiction),
		evidence: draft.evidence,
	};
}

export function ProposalPanel({ projectId, onSaved }: { projectId: string; onSaved?: () => void }) {
	const story = useStory();
	const work = useProject();
	const [styleDirty,setStyleDirty] = useState(false);
	const [advanced, setAdvanced] = useState(false);
	const [mix, setMix] = useState([0, 0]);
	const [custom, setCustom] = useState("");
	const [state, setState] = useState<State | null>(null);
	const [preview, setPreview] = useState<Preview | null>(null);
	const [editing, setEditing] = useState<{ slot: number; draft: Draft } | null>(null);
	const [segment, setSegment] = useState<SegmentForm>({ start: "", end: "", brief: "" });
	const [allowExternalTransfer, setAllowExternalTransfer] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [failed, setFailed] = useState("");

	const load = useCallback(async () => {
		if (!projectId) return;
		const response = await fetch(`/api/projects/${projectId}/proposals`, { cache: "no-store" });
		const result = (await response.json()) as State & { error?: string };
		if (!response.ok) throw new Error(result.error ?? "无法读取剧情提案。");
		setState(result);
		if (new URLSearchParams(location.search).has("manual") && !result.selected) setAdvanced(true);
		// 本段表单以服务端已保存的设定为基线；生成请求会把表单当前值一并落库。
		setSegment({
			start: result.window ? String(result.window.startYear) : "",
			end: result.window ? String(result.window.endYear) : "",
			brief: result.brief ?? "",
		});
	}, [projectId]);

	useEffect(() => {
		setState(null);
		setPreview(null);
		setEditing(null);
		load().catch((cause: unknown) => setFailed(cause instanceof Error ? cause.message : "无法读取剧情提案。"));
	}, [load]);

	async function request(payload: Record<string, unknown>, key: string) {
		if (!projectId) return null;
		setBusy(key);
		setFailed("");
		try {
			const response = await fetch(`/api/projects/${projectId}/proposals`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(payload),
			});
			const result = (await response.json()) as Record<string, unknown> & { error?: string };
			if (!response.ok) throw new Error(result.error ?? "剧情提案请求失败。");
			return result;
		} catch (cause) {
			setFailed(cause instanceof Error ? cause.message : "剧情提案请求失败。");
			return null;
		} finally {
			setBusy(null);
		}
	}

	// 提案与章纲共用同一条链路：选定后章纲步骤才解锁，因此选定/取消都要让外层刷新门禁。
	async function act(payload: Record<string, unknown>, key: string, done: string) {
		const result = await request(payload, key);
		if (!result) return;
		await load();
		await story.reload();
		setEditing(null);
		onSaved?.();
		toast.success(done);
	}

	if (failed && !state)
		return (
			<Alert variant="destructive">
				<AlertDescription>{failed}</AlertDescription>
			</Alert>
		);
	if (!state) {
		return (
			<div className="flex flex-col gap-2" aria-label="正在读取剧情提案">
				<div className="h-8 animate-pulse rounded-md bg-muted" />
				<div className="h-24 animate-pulse rounded-md bg-muted" />
			</div>
		);
	}

	const tokenPlan = state.billingMode === "token-plan";
	const stale = (proposal: Proposal) => proposal.stale ?? (state.inputHash !== null && proposal.inputHash !== state.inputHash);
	// 头部刚切换的完结状态先在本轮生效，不必等提案接口重新拉一次；服务端仍按库里的状态把关。
	const completed = state.completed || work.project.status === "completed";
	const input = state.arcVersion ? {brief:segment.brief} : segmentPayload(segment, completed);

	const choices = [...state.proposals, ...state.suggestions];
	const left = choices[mix[0]] ?? choices[0];
	const right = choices[mix[1]] ?? choices[0];
	const compose = (proposal: Partial<Proposal>) =>
		act(
			{
				action: "compose",
				proposal,
				inputHash: state.inputHash,
				revisions: state.proposals.map((p) => [p.slot, p.revision, p.status].join("-")).join(","),
			},
			"compose",
			"已选定方向，可以继续规划分卷。",
		);
	return (
		<section className="flex flex-col gap-5" aria-label="剧情提案">
			<header className="flex flex-wrap items-center justify-between gap-3">
				<h2 className="font-serif text-2xl">{state.selected?.title ?? "选择故事方向"}</h2>
				</header>
			{failed && !advanced && (
				<p role="alert" className="text-destructive">
					{failed}
				</p>
			)}
			{state.blocked ? (
				<Link className="underline" href={`/projects/${projectId}/setup/scope`}>
					{state.blocked}
				</Link>
			) : (
				<>
					{state.selected && (
						<div className="rounded-lg border bg-card p-5 text-sm leading-7">
							{stale(state.selected) && <p className="text-destructive">原提案的依据已经变化，请展开下方工具重新生成。</p>}
							<p>{state.selected.mainLine}</p>
							<p className="mt-2 text-muted-foreground">{state.selected.conflicts[0]}</p>
						</div>
					)}
					<section className="grid gap-3 rounded-xl border bg-card p-4">
						<label className="grid gap-2 text-sm font-medium">构思提示
							<Textarea aria-label="构思提示" rows={4} maxLength={briefCap} value={segment.brief} placeholder="例如，以失散兄妹为双视角，设计三种不同的重逢方式。避免巧合，写明每次选择的代价。" onChange={e=>setSegment({...segment,brief:e.target.value})}/>
						</label>
						<StyleEditor projectId={projectId} onDirty={setStyleDirty}/>
						<div className="flex flex-wrap items-center gap-3">
							<Button disabled={busy!==null || styleDirty || !allowExternalTransfer || !state.configured || !segment.brief.trim()} onClick={()=>void act({action:"generate",allowExternalTransfer:true,...input},"generate","构思已生成，请比较下方的故事方向。")}>
								{busy==="generate"?<LoaderCircle className="animate-spin"/>:<Sparkles/>} AI 辅助构思
							</Button>
							<Button variant="outline" disabled={!!busy} onClick={()=>void act({action:"window",brief:segment.brief},"window","提示已保存。")}>保存提示</Button>
							<span className="text-xs text-muted-foreground">{segment.brief.length}/{briefCap} 字</span>
						</div>
						{state.configured?<label className="flex gap-2 text-xs leading-5"><Checkbox checked={allowExternalTransfer} onCheckedChange={v=>setAllowExternalTransfer(v===true)}/>同意将提示、风格、人物、脉络与史料发送到百炼，消耗模型额度。已选方向保留，其他提案会更新。</label>:<p className="text-xs">在工作台设置中配置百炼 API Key 后即可使用 AI，也可以直接选择本地方向。</p>}
					</section>
					<details open={!state.selected || state.proposals.some(p=>p.source==="model" && p.status==="draft")} className="group">
						<summary className="cursor-pointer text-sm">{state.selected ? "更换或融合方向" : "比较故事方向，也可以自行构思"}</summary>
						<div className="my-4 grid gap-3 md:grid-cols-3">
							{choices.map((p, i) => (
								<article key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
									<span className="text-xs text-muted-foreground">方向 0{i + 1}</span>
									<h3 className="font-serif text-lg">{p.title}</h3>
									<p className="text-xs text-muted-foreground">{p.viewpoint}</p>
									<p className="line-clamp-5 text-sm leading-6">{p.mainLine}</p>
									<p className="text-sm">{p.conflicts[0]}</p>
									<details className="mb-3 text-xs leading-6">
										<summary className="cursor-pointer">故事详情</summary>
										{p.synopsis}
										<p>{p.fiction.join("、")}</p>
									</details>
									<Button
										className="mt-auto"
										variant="outline"
										disabled={!!busy || styleDirty || p.stale || p.status === "selected"}
										onClick={() =>
											void (p.slot
												? act({ action: "select", slot: p.slot }, "select", "已选定方向")
												: compose({ ...p, evidence: p.evidence.slice(0, 40) }))
										}
									>
										{p.status === "selected" ? "当前方向" : p.stale ? "依据已变化" : "采用此方向"}
									</Button>
								</article>
							))}
						</div>
						<div className="grid gap-3 rounded-lg border p-4 text-sm">
							{choices.length > 1 && (
								<div className="flex flex-wrap gap-3">
									{["视角与冲突", "主线与结局"].map((label, i) => (
										<label key={label}>
											{label}{" "}
											<select
												className="rounded border bg-background p-1"
												value={mix[i]}
												onChange={(e) => setMix(mix.map((n, j) => (i === j ? Number(e.target.value) : n)))}
											>
												{choices.map((p, j) => (
													<option key={j} value={j}>
														方向 {j + 1}
													</option>
												))}
											</select>
										</label>
									))}
								</div>
							)}
							<Textarea
								placeholder="自己设计故事，或补充融合要求，例如让主角在第二卷失去挚友"
								value={custom}
								onChange={(e) => setCustom(e.target.value)}
								maxLength={1600}
							/>
							{left && right && mix[0] !== mix[1] && (
								<p className="text-xs leading-6">
									{left.viewpoint} · {left.conflicts[0]}
									<br />
									{right.mainLine}
								</p>
							)}
							<div className="flex gap-3">
								<Button
									variant="outline"
									disabled={!!busy || !custom.trim()}
									onClick={() =>
										void compose({
											title: custom.slice(0, 32),
											mainLine: custom,
											synopsis: custom,
											viewpoint: "主角限知",
											conflicts: [custom],
											fiction: ["作者自拟情节，历史事实另行核对"],
											evidence: [],
										})
									}
								>
									采用自拟故事
								</Button>
								{left && right && mix[0] !== mix[1] && (
									<Button
										disabled={!!busy || left.stale || right.stale}
										onClick={() =>
											void compose({
												...right,
												title: (left.title + " · " + right.title).slice(0, 120),
												viewpoint: left.viewpoint,
												conflicts: left.conflicts,
												mainLine: (custom + " " + right.mainLine).trim().slice(0, 4000),
												fiction: [...new Set([...left.fiction, ...right.fiction])].slice(0, 20),
												evidence: [...new Set([...left.evidence, ...right.evidence])].slice(0, 40),
											})
										}
									>
										采用融合方向
									</Button>
								)}
							</div>
						</div>
					</details>
					{state.selected && !stale(state.selected) && <StoryArcPage styleDirty={styleDirty} key={state.selected.slot + "-" + state.selected.revision} />}
				</>
			)}
			<Button className="self-start" variant="outline" onClick={() => setAdvanced(!advanced)}>
				{advanced ? "收起工具" : "本地提案、取材区间与版本记录"}
			</Button>
			<div hidden={!advanced}>
				<div className="flex flex-wrap items-center gap-2">
					<Badge variant={state.evidence.length ? "success" : "warning"}>{state.evidence.length} 条已采用史实</Badge>
					{state.selected ? (
						<Badge variant="success">{`已选定第 ${state.selected.slot} 份 · r${state.selected.revision} · ${sourceLabels[state.selected.source]}`}</Badge>
					) : (
						<Badge variant="warning">未选定提案，章纲步骤锁定</Badge>
					)}
					{state.specVersion !== null && <Badge variant="outline">写作规格 v{state.specVersion}</Badge>}
					{state.model && <Badge variant="outline">{state.model}</Badge>}
					<Badge variant="outline">{tokenPlan ? "Token Plan" : "按量计费"}</Badge>
					{!state.configured && <Badge variant="warning">未配置 API Key</Badge>}
				</div>

				{state.blocked ? (
					<Alert>
						<AlertDescription>{state.blocked}</AlertDescription>
					</Alert>
				) : (
					<>
						<p className="text-[11px] leading-relaxed text-muted-foreground">
							提案展示视角、主线、冲突与虚构边界。本地提案零 Token、不外发；
							可先填写创作设想，稍后补充人物与史实。重新生成只替换未选定的提案，选定的一份保持不动。
						</p>
						{state.arcVersion ? (
							<p className="text-sm text-muted-foreground">
								取材使用已确认的故事脉络第 {state.arcVersion} 版。{" "}
								<Link className="underline" href={`/projects/${projectId}/setup/arc`}>
									查看故事脉络
								</Link>
							</p>
						) : (
							<section className="flex flex-col gap-2 rounded-sm border border-border bg-surface-sunken/50 px-2.5 py-2" aria-label="本段设定">
								<div className="flex flex-wrap items-center gap-2">
									<span className="text-[11px] font-medium text-foreground">本段依据</span>
									<Badge variant={state.window ? "outline" : "secondary"}>
										{state.window ? `${state.window.startYear} 至 ${state.window.endYear} 年` : "全部已采用事件"}
									</Badge>
									<Badge variant={state.evidence.length ? "success" : "warning"}>
										{`入提案 ${state.evidence.length} 条`}
										{state.window ? ` / 已采用 ${state.totalEvents} 条` : ""}
									</Badge>
									{completed && <Badge variant="secondary">作品已完结，区间锁定</Badge>}
								</div>
								{!completed && (
									<div className="flex flex-wrap items-end gap-2">
										<label className="flex flex-col gap-1">
											<Label htmlFor="segment-start" className="text-[11px]">
												起始年
											</Label>
											<Input
												id="segment-start"
												type="number"
												className="h-8 w-28 text-[12px]"
												value={segment.start}
												placeholder={state.bounds ? String(state.bounds.startYear) : "不限"}
												onChange={(event) => setSegment({ ...segment, start: event.target.value })}
											/>
										</label>
										<label className="flex flex-col gap-1">
											<Label htmlFor="segment-end" className="text-[11px]">
												结束年
											</Label>
											<Input
												id="segment-end"
												type="number"
												className="h-8 w-28 text-[12px]"
												value={segment.end}
												placeholder={state.bounds ? String(state.bounds.endYear) : "不限"}
												onChange={(event) => setSegment({ ...segment, end: event.target.value })}
											/>
										</label>
										<Button
											size="sm"
											variant="outline"
											disabled={busy !== null || !state.bounds}
											title="取全部已采用事件的最早与最晚年份。"
											onClick={() => state.bounds && setSegment({ ...segment, start: String(state.bounds.startYear), end: String(state.bounds.endYear) })}
										>
											取全段
										</Button>
										<Button
											size="sm"
											variant="ghost"
											disabled={busy !== null || !state.window}
											title="恢复为不限制年份"
											onClick={() => setSegment({ ...segment, start: "", end: "" })}
										>
											清除区间
										</Button>
									</div>
								)}
								<div className="flex flex-wrap items-center gap-2">
									<Button
										size="sm"
										variant="outline"
										disabled={busy !== null}
										onClick={() => void act({ action: "window", ...segmentPayload(segment, completed) }, "window", "本段设定已保存。")}
									>
										{busy === "window" ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />} 保存本段设定
									</Button>
									<span className="text-[11px] leading-relaxed text-muted-foreground">
										{`${segment.brief.length}/${briefCap} 字 · 三个生成按钮都会先保存这里的设定再生成；改动起止年份会让已选定提案过期。`}
									</span>
								</div>
							</section>
						)}
						<div className="flex flex-wrap items-center gap-2">
							<Button
								size="sm"
								variant="outline"
								disabled={busy !== null}
								onClick={() => void act({ action: "local", ...input }, "local", "已按当前取材生成本地提案，可核对后选定。")}
							>
								{busy === "local" ? <LoaderCircle size={14} className="animate-spin" /> : <Wand2 size={14} />} 本地提案
							</Button>
							<Button
								size="sm"
								variant="outline"
								disabled={busy !== null}
								onClick={async () => {
									const result = await request(input, "preview");
									if (result) {
										setPreview(result as unknown as Preview);
										await load();
										toast.success("已展开将要外发的内容与用量上限，未发送任何请求。");
									}
								}}
							>
								<Eye size={14} /> 预览外发内容
							</Button>
							</div>

						{preview?.estimate && (
							<p className="rounded-sm border border-border bg-surface-sunken/60 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
								输入约 {preview.estimate.inputTokenAllowance.toLocaleString()} · 输出上限 {preview.estimate.maxOutputTokens.toLocaleString()} · 合计工作量{" "}
								{preview.estimate.tokenAllowance.toLocaleString()} Token
								{tokenPlan ? "；Token Plan 不折算人民币，实际消耗以百炼控制台为准。" : `；费用上限约 ¥${(preview.estimate.ceilingCny ?? 0).toFixed(3)}。`}
							</p>
						)}
						{preview && (
							<details className="rounded-sm border border-border bg-surface-sunken/60 px-2.5 py-2">
								<summary className="cursor-pointer text-[11px] text-muted-foreground">查看完整提示词与资料</summary>
								<pre className="mt-2 max-h-64 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
									{preview.prompt.system}
								</pre>
								<pre className="mt-2 max-h-96 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
									{JSON.stringify(preview.prompt.user, null, 2)}
								</pre>
							</details>
						)}
					</>
				)}

				{state.proposals.length === 0 && !state.blocked && (
					<p className="text-[12px] leading-relaxed text-muted-foreground">还没有提案，先点「本地提案」零成本生成三份，或核对预览后调用模型。</p>
				)}

				{state.proposals.map((proposal) => {
					const isEditing = editing?.slot === proposal.slot;
					const draft = isEditing ? editing.draft : null;
					const outdated = stale(proposal);
					return (
						<article key={proposal.slot} className="flex flex-col gap-2 rounded-sm border border-border bg-surface px-2.5 py-2">
							<div className="flex flex-wrap items-center gap-2">
								<span className="font-mono text-[10px] text-muted-foreground">#{String(proposal.slot).padStart(2, "0")}</span>
								<strong className="text-[12.5px] text-foreground">{proposal.title}</strong>
								<Badge variant="outline">{sourceLabels[proposal.source]}</Badge>
								<Badge variant="outline">{`r${proposal.revision}`}</Badge>
								{proposal.status === "selected" && <Badge variant="success">已选定</Badge>}
								{proposal.brief && (
									<Badge variant="outline" title={`生成时的作者录入：${proposal.brief}`}>
										依录入
									</Badge>
								)}
								{outdated && <Badge variant="warning">依据的史实已变化</Badge>}
								{proposal.specVersion !== null && <Badge variant="outline">规格 v{proposal.specVersion}</Badge>}
							</div>

							{isEditing && draft ? (
								<div className="flex flex-col gap-2">
									<label className="flex flex-col gap-1.5">
										<Label htmlFor={`proposal-title-${proposal.slot}`}>标题</Label>
										<Input
											id={`proposal-title-${proposal.slot}`}
											maxLength={120}
											value={draft.title}
											onChange={(event) => setEditing({ slot: proposal.slot, draft: { ...draft, title: event.target.value } })}
										/>
									</label>
									<label className="flex flex-col gap-1.5">
										<Label htmlFor={`proposal-viewpoint-${proposal.slot}`}>叙述视角</Label>
										<Textarea
											id={`proposal-viewpoint-${proposal.slot}`}
											rows={2}
											maxLength={300}
											value={draft.viewpoint}
											onChange={(event) => setEditing({ slot: proposal.slot, draft: { ...draft, viewpoint: event.target.value } })}
										/>
									</label>
									<label className="flex flex-col gap-1.5">
										<Label htmlFor={`proposal-mainline-${proposal.slot}`}>主线</Label>
										<Textarea
											id={`proposal-mainline-${proposal.slot}`}
											rows={4}
											maxLength={4000}
											value={draft.mainLine}
											onChange={(event) => setEditing({ slot: proposal.slot, draft: { ...draft, mainLine: event.target.value } })}
										/>
									</label>
									<label className="flex flex-col gap-1.5">
										<Label htmlFor={`proposal-synopsis-${proposal.slot}`}>梗概</Label>
										<Textarea
											id={`proposal-synopsis-${proposal.slot}`}
											rows={3}
											maxLength={6000}
											value={draft.synopsis}
											onChange={(event) => setEditing({ slot: proposal.slot, draft: { ...draft, synopsis: event.target.value } })}
										/>
									</label>
									<label className="flex flex-col gap-1.5">
										<Label htmlFor={`proposal-conflicts-${proposal.slot}`}>主要冲突（每行一条）</Label>
										<Textarea
											id={`proposal-conflicts-${proposal.slot}`}
											rows={3}
											value={draft.conflicts}
											onChange={(event) => setEditing({ slot: proposal.slot, draft: { ...draft, conflicts: event.target.value } })}
										/>
									</label>
									<label className="flex flex-col gap-1.5">
										<Label htmlFor={`proposal-fiction-${proposal.slot}`}>虚构边界（每行一条）</Label>
										<Textarea
											id={`proposal-fiction-${proposal.slot}`}
											rows={3}
											value={draft.fiction}
											onChange={(event) => setEditing({ slot: proposal.slot, draft: { ...draft, fiction: event.target.value } })}
										/>
									</label>
									<div className="flex flex-col gap-1.5">
										<Label>依据的证据编号</Label>
										<div className="flex flex-wrap gap-x-3 gap-y-1">
											{state.evidence.map((item) => {
												const checked = draft.evidence.includes(item.id);
												return (
													<label
														className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
														key={item.id}
														title={`${item.start}—${item.end} ${item.title}`}
													>
														<Checkbox
															checked={checked}
															onCheckedChange={(value) =>
																setEditing({
																	slot: proposal.slot,
																	draft: {
																		...draft,
																		evidence: value === true ? [...draft.evidence, item.id] : draft.evidence.filter((id) => id !== item.id),
																	},
																})
															}
														/>
														<span className="font-mono">{item.id}</span>
													</label>
												);
											})}
										</div>
									</div>
									<div className="flex items-center gap-2">
										<Button
											size="sm"
											disabled={busy !== null}
											onClick={() =>
												void act({ action: "save", slot: proposal.slot, proposal: fromDraft(draft) }, `save-${proposal.slot}`, "提案修改已另存为新版本。")
											}
										>
											{busy === `save-${proposal.slot}` ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />} 保存修改
										</Button>
										<Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
											<X size={14} /> 取消
										</Button>
									</div>
								</div>
							) : (
								<>
									{proposal.brief && (
										<p className="text-[11px] leading-relaxed text-muted-foreground">
											<strong className="text-foreground">本段录入：</strong>
											{proposal.brief}
										</p>
									)}
									<p className="text-[11px] leading-relaxed text-muted-foreground">
										<strong className="text-foreground">视角：</strong>
										{proposal.viewpoint}
									</p>
									<p className="text-[11px] leading-relaxed text-muted-foreground">
										<strong className="text-foreground">主线：</strong>
										{proposal.mainLine}
									</p>
									{proposal.synopsis && (
										<p className="text-[11px] leading-relaxed text-muted-foreground">
											<strong className="text-foreground">梗概：</strong>
											{proposal.synopsis}
										</p>
									)}
									<ul className="flex flex-col gap-0.5">
										{proposal.conflicts.map((item, index) => (
											<li className="text-[11px] leading-relaxed text-muted-foreground" key={index}>
												<strong className="text-foreground">冲突：</strong>
												{item}
											</li>
										))}
										{proposal.fiction.map((item, index) => (
											<li className="text-[11px] leading-relaxed text-muted-foreground" key={`fiction-${index}`}>
												<strong className="text-foreground">虚构：</strong>
												{item}
											</li>
										))}
									</ul>
									<p className="text-[11px] leading-relaxed text-muted-foreground">
										<strong className="text-foreground">依据：</strong>
										{proposal.evidence.join("、") || "无"}
									</p>

									<div className="flex flex-wrap items-center gap-2">
										{proposal.status === "selected" ? (
											<Button
												size="sm"
												variant="outline"
												disabled={busy !== null}
												onClick={() =>
													void act({ action: "unselect", slot: proposal.slot }, `unselect-${proposal.slot}`, "已取消选定，章纲需重新选定提案后才能生成。")
												}
											>
												<X size={14} /> 取消选定
											</Button>
										) : (
											<Button
												size="sm"
												disabled={busy !== null || outdated}
												title={outdated ? "该提案依据的史实已变化，请重新生成后再选定。" : undefined}
												onClick={() =>
													void act(
														{ action: "select", slot: proposal.slot },
														`select-${proposal.slot}`,
														`已选定第 ${proposal.slot} 份提案，可进入章纲步骤。`,
													)
												}
											>
												{busy === `select-${proposal.slot}` ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />} 选定此方案
											</Button>
										)}
										<Button
											size="sm"
											variant="ghost"
											disabled={busy !== null}
											onClick={() => setEditing({ slot: proposal.slot, draft: toDraft(proposal) })}
										>
											<Save size={14} /> 编辑
										</Button>
									</div>

									{(() => {
										const earlier = (state.history.find((item) => item.slot === proposal.slot)?.revisions ?? []).filter(
											(item) => item.revision !== proposal.revision,
										);
										if (!earlier.length) return null;
										return (
											<details className="text-[11px] text-muted-foreground">
												<summary className="cursor-pointer">历史版本（{earlier.length + 1}）</summary>
												<ul className="mt-1 flex flex-col gap-1">
													{earlier.map((item) => (
														<li className="flex flex-col gap-0.5 rounded-sm border border-border bg-surface-sunken/60 px-2 py-1.5" key={item.revision}>
															<span className="flex flex-wrap items-center gap-2">
																<span className="font-mono text-[10px]">{`r${item.revision}`}</span>
																<strong className="text-foreground">{item.title}</strong>
																<Badge variant="outline">{sourceLabels[item.source]}</Badge>
																<span>{item.status === "superseded" ? "已被新版替换" : item.status === "selected" ? "当前选定" : "草稿"}</span>
																<span>{`规格 ${item.specVersion === null ? "未记录" : `v${item.specVersion}`}`}</span>
															</span>
															<span>{`视角：${item.viewpoint}`}</span>
															<span>{`主线：${item.mainLine}`}</span>
															{item.synopsis && <span>{`梗概：${item.synopsis}`}</span>}
															{item.conflicts.map((line, index) => (
																<span key={`conflict-${index}`}>{`冲突：${line}`}</span>
															))}
															{item.fiction.map((line, index) => (
																<span key={`fiction-${index}`}>{`虚构：${line}`}</span>
															))}
															<span>{`依据：${item.evidence.join("、") || "无"}`}</span>
														</li>
													))}
												</ul>
											</details>
										);
									})()}
								</>
							)}
						</article>
					);
				})}

				{failed && state.blocked === null && (
					<Alert variant="destructive">
						<AlertDescription>{failed}</AlertDescription>
					</Alert>
				)}
			</div>
		</section>
	);
}
