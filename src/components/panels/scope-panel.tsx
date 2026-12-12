"use client";

import { useEffect, useState, type FormEvent } from "react";
import { astronomicalToHistorical, historicalToAstronomical } from "@/lib/history-time";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { freedoms, type VolumePlan } from "@/lib/volume-plan";
import { Textarea } from "@/components/ui/textarea";
import { HistoryTimeline } from "@/components/panels/history-timeline";

type Scope = { startYear: string; endYear: string; region: string };
const empty: Scope = { startYear: "", endYear: "", region: "" };

export function ScopePanel({ projectId, onSaved }: { projectId: string; onSaved?: () => void }) {
	const router = useRouter();
	const [brief, setBrief] = useState("");
	const [target, setTarget] = useState("100");
	const [plan, setPlan] = useState<VolumePlan>();
	const [manual, setManual] = useState(false);
	const key = "novel-idea-" + projectId;
	const [scope, setScope] = useState<Scope>(empty);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState("");

	useEffect(() => {
		const controller = new AbortController();
		setLoading(true);
		setMessage("");
		setScope(empty);
		fetch(`/api/projects/${projectId}/scope`, { cache: "no-store", signal: controller.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error("无法读取历史范围。");
				return response.json() as Promise<{ brief: string; plan: VolumePlan; scope?: { startYear: number; endYear: number; region: string } | null }>;
			})
			.then((data) => {
				setPlan(data.plan);
				setBrief(localStorage.getItem(key) ?? data.brief);
				setTarget(String(data.plan.target ?? (data.scope ? 0 : 100)));
				if (data.scope) {
					setScope({
						startYear: String(astronomicalToHistorical(data.scope.startYear)),
						endYear: String(astronomicalToHistorical(data.scope.endYear)),
						region: data.scope.region,
					});
				}
			})
			.catch((cause: unknown) => {
				if (cause instanceof Error && cause.name === "AbortError") return;
				setMessage("无法读取历史范围。");
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false);
			});
		return () => controller.abort();
	}, [projectId, key]);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!plan || !Number(scope.startYear) || !Number(scope.endYear)) return setMessage("请填写非零年份，公元前用负数。");
		setSaving(true);
		setMessage("");
		try {
			const response = await fetch(`/api/projects/${projectId}/scope`, {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					startYear: historicalToAstronomical(Number(scope.startYear)),
					endYear: historicalToAstronomical(Number(scope.endYear)),
					region: scope.region,
					idea: { revision: plan.revision, mode: plan.mode, brief, target: Number(target) },
				}),
			});
			const result = (await response.json()) as { error?: string };
			if (!response.ok) throw new Error(result.error ?? "保存失败。");
			localStorage.removeItem(key);
			setPlan({ ...plan, revision: plan.revision + 1 });
			router.push(`/projects/${projectId}/setup/proposals${manual ? "?manual=1" : ""}`);
			onSaved?.();
		} catch (cause) {
			setMessage(cause instanceof Error ? cause.message : "保存失败。");
		} finally {
			setSaving(false);
		}
	}

	return (
		<section className="flex flex-col gap-3" aria-label="历史范围">
			<h2 className="font-serif text-2xl">你想写一个怎样的故事？</h2>
			{loading ? (
				<div className="flex flex-col gap-2">
					<Skeleton className="h-9" />
					<Skeleton className="h-9" />
					<Skeleton className="h-9" />
				</div>
			) : (
				<form className="flex flex-col gap-3" onSubmit={submit} onChange={() => setMessage("")}>
					<div className="flex gap-2">
						{["快速创作", "自主规划"].map((name, i) => (
							<Button
								key={name}
								type="button"
								size="sm"
								variant={manual === !!i ? "secondary" : "ghost"}
								aria-pressed={manual === !!i}
								onClick={() => setManual(!!i)}
							>
								{name}
							</Button>
						))}
					</div>
					<Textarea
						className="min-h-32 text-base"
						aria-label="创作想法"
						placeholder="谁想做成什么事？有什么阻碍？可以只写一句话。"
						maxLength={2000}
						value={brief}
						onChange={(e) => {
							setBrief(e.target.value);
							localStorage.setItem(key, e.target.value);
						}}
					/>
					<p className="text-xs text-muted-foreground">想法草稿自动保存在本机。填写起止年份，公元前用负数。</p>
					<div className="grid grid-cols-2 gap-2">
						<label className="flex flex-col gap-1.5">
							<Label htmlFor="scope-start">起始年份</Label>
							<Input
								id="scope-start"
								type="number"
								required
								min={-10000}
								max={10000}
								value={scope.startYear}
								onChange={(event) => setScope({ ...scope, startYear: event.target.value })}
							/>
						</label>
						<label className="flex flex-col gap-1.5">
							<Label htmlFor="scope-end">结束年份</Label>
							<Input
								id="scope-end"
								type="number"
								required
								min={-10000}
								max={10000}
								value={scope.endYear}
								onChange={(event) => setScope({ ...scope, endYear: event.target.value })}
							/>
						</label>
					</div>
					<details open={manual}>
						<summary className="cursor-pointer text-sm">按历史时期选年 · 地域与参考资料</summary>
						<HistoryTimeline
							key={projectId}
							from={scope.startYear}
							to={scope.endYear}
							onSelect={(startYear, endYear) => {
								setMessage("");
								setScope((previous) => ({ ...previous, startYear, endYear }));
							}}
						/>
						<label className="flex flex-col gap-1.5">
							<Label htmlFor="scope-region">区域（可留空）</Label>
							<Input
								id="scope-region"
								maxLength={200}
								value={scope.region}
								placeholder="例如：关中、江南；留空表示不限区域"
								onChange={(event) => setScope({ ...scope, region: event.target.value })}
							/>
						</label>
						<div className="my-3 flex gap-4 text-sm underline">
							{[
								["references", "参考小说与史料"],
								["people", "人物库"],
								["events", "历史事件"],
							].map(([slug, label]) => (
								<Link key={slug} href={`/projects/${projectId}/setup/${slug}`}>
									{label}
								</Link>
							))}
						</div>
					</details>
					{plan && (
						<div className="grid gap-4 py-3 sm:grid-cols-2">
							<label className="grid gap-2 text-sm">
								创作类型
								<select
									className="rounded-md border bg-background px-3 py-2"
									value={plan.mode}
									onChange={(e) => setPlan({ ...plan, mode: e.target.value as VolumePlan["mode"] })}
								>
									{freedoms.map((m) => (
										<option key={m}>{m}</option>
									))}
								</select>
							</label>
							{plan.volumes.length ? (
								<Link className="self-end text-sm underline" href={`/projects/${projectId}/setup/arc`}>
									已分卷 · 调整篇幅
								</Link>
							) : (
								<label className="grid gap-2 text-sm">
									预计章数（0 表示暂不分卷）
									<Input type="number" required min={0} max={1000} value={target} onChange={(e) => setTarget(e.target.value)} />
								</label>
							)}
						</div>
					)}
					<div className="flex items-center gap-2">
						<Button type="submit" size="sm" disabled={saving || !plan}>
							{saving ? "保存中…" : manual ? "保存并自主规划 →" : "开始构思故事 →"}
						</Button>
						{message && (
							<p className="text-[11px] leading-snug text-muted-foreground" role="status">
								{message}
							</p>
						)}
					</div>
				</form>
			)}
		</section>
	);
}
