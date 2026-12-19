"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronDown, Clock, FileText, Folder, Pencil, Route, ScrollText, Zap } from "lucide-react";
import { astronomicalToHistorical, historicalToAstronomical } from "@/lib/history-time";
import { freedoms, type VolumePlan } from "@/lib/volume-plan";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { HistoryTimeline } from "@/components/panels/history-timeline";

type Scope = { startYear: string; endYear: string; region: string };
const empty: Scope = { startYear: "", endYear: "", region: "" };

const selectClass =
	"h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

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
		<section className="flex flex-col" aria-label="历史范围">
			<header className="mb-[18px] flex flex-wrap items-end justify-between gap-x-[18px] gap-y-2.5">
				<div>
					<h2 className="font-serif text-2xl leading-tight tracking-[0.01em] text-foreground">创作设想</h2>
					<p className="mt-1.5 text-[12.5px] text-muted-foreground">先确定想写的故事和年代范围，AI 会基于此给出三个故事方向。</p>
				</div>
				<Badge variant="outline">步骤 01 / 05</Badge>
			</header>
			{loading ? (
				<div className="flex flex-col gap-3.5">
					<Skeleton className="h-[92px] rounded-lg" />
					<Skeleton className="h-[196px] rounded-lg" />
					<Skeleton className="h-[168px] rounded-lg" />
				</div>
			) : (
				<form className="flex flex-col gap-3.5" onSubmit={submit} onChange={() => setMessage("")}>
					<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
						<SectionHead icon={<Zap size={14} aria-hidden="true" />} title="创作方式" hint="决定下一步是直接生成方向，还是由你自主规划" />
						<div className="flex flex-wrap items-center gap-3">
							<div role="group" aria-label="创作方式" className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-[3px]">
								{["快速创作", "自主规划"].map((name, i) => {
									const active = manual === !!i;
									return (
										<button
											key={name}
											type="button"
											aria-pressed={active}
											onClick={() => setManual(!!i)}
											className={
												active
													? "inline-flex h-7 items-center rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm transition-colors"
													: "inline-flex h-7 items-center rounded-md px-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
											}
										>
											{name}
										</button>
									);
								})}
							</div>
							<p className="min-w-[220px] flex-1 text-[11.5px] leading-relaxed text-muted-foreground">
								快速创作：保存后由 AI 生成三个故事方向。自主规划：先自行查看史料、人物库，再进入章节规划。
							</p>
						</div>
					</section>

					<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
						<SectionHead icon={<Pencil size={14} aria-hidden="true" />} title="想写的故事" hint="可选 · 不填则按年代与史料自动取材" />
						<Textarea
							className="min-h-[112px] text-sm leading-[1.8]"
							aria-label="创作想法"
							placeholder="写一句话即可：谁、在什么年代、经历什么。"
							maxLength={2000}
							value={brief}
							onChange={(e) => {
								setBrief(e.target.value);
								localStorage.setItem(key, e.target.value);
							}}
						/>
						<div className="mt-1.5 flex items-center justify-between gap-3 text-[11px] text-muted-foreground/80">
							<span>不必写大纲，后续可以在「故事构思」里调整方向。</span>
							<span className="font-mono text-[10.5px] tabular-nums">{brief.length} / 2000</span>
						</div>
					</section>

					<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
						<SectionHead icon={<Clock size={14} aria-hidden="true" />} title="历史范围" hint="起止年份决定古籍语料的取材窗口" />
						<div className="grid gap-3 sm:grid-cols-2">
							<label className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-foreground">起始年份</span>
								<span className="relative block">
									<Input
										id="scope-start"
										type="number"
										required
										min={-10000}
										max={10000}
										value={scope.startYear}
										onChange={(event) => setScope({ ...scope, startYear: event.target.value })}
										className="pr-8 tabular-nums"
									/>
									<span className="pointer-events-none absolute inset-y-0 right-2.5 grid place-items-center text-[11px] text-muted-foreground">年</span>
								</span>
							</label>
							<label className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-foreground">结束年份</span>
								<span className="relative block">
									<Input
										id="scope-end"
										type="number"
										required
										min={-10000}
										max={10000}
										value={scope.endYear}
										onChange={(event) => setScope({ ...scope, endYear: event.target.value })}
										className="pr-8 tabular-nums"
									/>
									<span className="pointer-events-none absolute inset-y-0 right-2.5 grid place-items-center text-[11px] text-muted-foreground">年</span>
								</span>
							</label>
						</div>

						<details open={manual} className="group mt-3 overflow-hidden rounded-[10px] border border-border bg-surface">
							<summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-[12.5px] text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
								<Clock size={13} aria-hidden="true" />
								按历史时期选年 · 地域与参考资料
								<ChevronDown size={14} aria-hidden="true" className="ml-auto text-muted-foreground/70 transition-transform group-open:rotate-180" />
							</summary>
							<div className="flex flex-col gap-3 border-t border-border px-3.5 pt-3 pb-3.5">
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
									<span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
										地域与政权 <small className="font-normal text-muted-foreground/80">可选</small>
									</span>
									<Input
										id="scope-region"
										maxLength={200}
										value={scope.region}
										placeholder="例如：北魏、六镇、洛阳"
										onChange={(event) => setScope({ ...scope, region: event.target.value })}
									/>
								</label>
								<div className="flex flex-col gap-1.5">
									<span className="text-xs font-medium text-foreground">相关入口</span>
									<div className="flex flex-wrap gap-1.5">
										{[
											["references", "参考小说与史料", ScrollText],
											["people", "人物库", Folder],
											["events", "历史事件", Route],
										].map(([slug, label, Icon]) => {
											const IconComponent = Icon as typeof ScrollText;
											return (
												<Button key={slug as string} asChild variant="outline" size="sm">
													<Link href={`/projects/${projectId}/setup/${slug}`}>
														<IconComponent size={13} aria-hidden="true" />{label as string}
													</Link>
												</Button>
											);
										})}
									</div>
								</div>
							</div>
						</details>
					</section>

					{plan && (
						<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
							<SectionHead icon={<FileText size={14} aria-hidden="true" />} title="篇幅" hint="用于估算章节数量与每章取材量" />
							<div className="grid gap-3 sm:grid-cols-2">
								<label className="flex flex-col gap-1.5">
									<span className="text-xs font-medium text-foreground">创作类型</span>
									<select
										className={selectClass}
										value={plan.mode}
										onChange={(e) => setPlan({ ...plan, mode: e.target.value as VolumePlan["mode"] })}
									>
										{freedoms.map((m) => (
											<option key={m}>{m}</option>
										))}
									</select>
								</label>
								{plan.volumes.length ? (
									<div className="flex flex-col gap-1.5">
										<span className="text-xs font-medium text-foreground">章节与分卷</span>
										<div>
											<Button asChild variant="outline" size="sm">
												<Link href={`/projects/${projectId}/setup/arc`}>已分卷 · 调整篇幅</Link>
											</Button>
										</div>
									</div>
								) : (
									<label className="flex flex-col gap-1.5">
										<span className="text-xs font-medium text-foreground">
											预计章数 <small className="font-normal text-muted-foreground/80">0 表示暂不分卷</small>
										</span>
										<span className="relative block">
											<Input
												type="number"
												required
												min={0}
												max={1000}
												value={target}
												className="pr-8 tabular-nums"
												onChange={(e) => setTarget(e.target.value)}
											/>
											<span className="pointer-events-none absolute inset-y-0 right-2.5 grid place-items-center text-[11px] text-muted-foreground">章</span>
										</span>
									</label>
								)}
							</div>
						</section>
					)}

					<div className="flex flex-wrap items-center gap-3 pt-0.5">
						<p className="min-w-[180px] flex-1 text-[11.5px] leading-relaxed text-muted-foreground">
							{message ? <span role="status">{message}</span> : "保存后进入「故事构思」，年代和想法可随时回来修改。"}
						</p>
						<Button type="submit" size="lg" disabled={saving || !plan}>
							{saving ? "保存中…" : manual ? "保存并自主规划" : "开始构思故事"}
							<ArrowRight aria-hidden="true" />
						</Button>
					</div>
				</form>
			)}
		</section>
	);
}
