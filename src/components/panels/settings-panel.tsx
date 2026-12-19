"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
	AlertTriangle,
	Check,
	CheckCircle2,
	Copy,
	KeyRound,
	LoaderCircle,
	RefreshCw,
	ScrollText,
	ShieldCheck,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type ModelsResponse = {
	provider?: string;
	billingMode?: string;
	region?: string;
	baseURL?: string;
	configured?: boolean;
	writingModel?: string;
	fastModel?: string;
	models?: Record<string, { name: string; role: string; inputPricePerMillion: number; outputPricePerMillion: number }>;
	error?: string;
};

type PublishConfigResponse = {
	configured?: boolean;
	endpoint?: string;
	threshold?: number;
	error?: string;
};

const contentSecurityEndpoints = [
	["green-cip.cn-shanghai.aliyuncs.com", "上海"],
	["green-cip.cn-beijing.aliyuncs.com", "北京"],
] as const;

const contentSecurityEnvNames = "CONTENT_SECURITY_ACCESS_KEY_ID · CONTENT_SECURITY_ACCESS_KEY_SECRET";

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

function StatTile({ label, value, dot }: { label: string; value: ReactNode; dot?: "success" | "warning" | "muted" }) {
	return (
		<div className="rounded-[10px] bg-surface px-3.5 py-3 ring-1 ring-border ring-inset">
			<span className="block text-[10.5px] tracking-[0.1em] text-muted-foreground/80">{label}</span>
			<strong className="mt-1 flex items-center gap-1.5 font-serif text-[15px] font-semibold text-foreground">
				{dot && (
					<span
						aria-hidden="true"
						className={cn(
							"size-[7px] shrink-0 rounded-full ring-[3px]",
							dot === "success" && "bg-success ring-success/20",
							dot === "warning" && "bg-warning ring-warning/20",
							dot === "muted" && "bg-muted-foreground/50 ring-muted",
						)}
					/>
				)}
				{value}
			</strong>
		</div>
	);
}

export function SettingsPanel() {
	const router = useRouter();
	const [tab, setTab] = useState<"models" | "publish">("models");
	const [copied, setCopied] = useState<string | null>(null);
	const [data, setData] = useState<ModelsResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [failed, setFailed] = useState("");
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState(false);
	const [apiKey, setApiKey] = useState("");
	const [writingModel, setWritingModel] = useState("");
	const [fastModel, setFastModel] = useState("");
	const [publishConfig, setPublishConfig] = useState<PublishConfigResponse | null>(null);
	const [publishFailed, setPublishFailed] = useState("");
	const [publishSaving, setPublishSaving] = useState(false);
	const [publishSaved, setPublishSaved] = useState(false);
	const [endpoint, setEndpoint] = useState<string>(contentSecurityEndpoints[0][0]);
	const [threshold, setThreshold] = useState("60");

	async function loadPublish() {
		try {
			const response = await fetch("/api/publish-config", { cache: "no-store" });
			const result = (await response.json()) as PublishConfigResponse;
			if (!response.ok) throw new Error(result.error ?? "无法读取发布自检配置。");
			setPublishConfig(result);
			setEndpoint(result.endpoint ?? contentSecurityEndpoints[0][0]);
			setThreshold(String(result.threshold ?? 60));
		} catch (cause) {
			setPublishFailed(cause instanceof Error ? cause.message : "无法读取发布自检配置。");
		}
	}

	async function load() {
		setLoading(true);
		setFailed("");
		try {
			const response = await fetch("/api/models", { cache: "no-store" });
			const result = (await response.json()) as ModelsResponse;
			if (!response.ok) throw new Error(result.error ?? "无法读取百炼配置。");
			setData(result);
			setWritingModel(result.writingModel ?? "");
			setFastModel(result.fastModel ?? "");
			return true;
		} catch (cause) {
			setFailed(cause instanceof Error ? cause.message : "无法读取百炼配置。");
			setData(null);
			return false;
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void load();
		void loadPublish();
		const requested = new URLSearchParams(location.search).get("tab");
		if (requested === "publish" || requested === "models") setTab(requested);
	}, []);

	function chooseTab(next: "models" | "publish") {
		setTab(next);
		try {
			const url = new URL(location.href);
			if (next === "models") url.searchParams.delete("tab");
			else url.searchParams.set("tab", next);
			history.replaceState(null, "", url);
		} catch {
			// 地址无法更新时仍保持页内切换。
		}
	}

	async function copyText(key: string, text: string) {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(key);
			window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 1400);
		} catch {
			// 剪贴板不可用时忽略，文本仍可手动选择复制。
		}
	}

	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setSaving(true);
		setFailed("");
		setSaved(false);
		try {
			const response = await fetch("/api/models", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ apiKey, writingModel, fastModel }),
			});
			const result = await response.json() as { error?: string };
			if (!response.ok) throw new Error(result.error ?? "无法保存模型配置。");
			setApiKey("");
			if (!await load()) return;
			setSaved(true);
			router.refresh();
		} catch (cause) {
			setFailed(cause instanceof Error ? cause.message : "无法保存模型配置。");
		} finally {
			setSaving(false);
		}
	}

	async function savePublishConfig(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setPublishSaving(true);
		setPublishFailed("");
		setPublishSaved(false);
		try {
			const response = await fetch("/api/publish-config", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ endpoint, threshold: Number(threshold) }),
			});
			const result = (await response.json()) as PublishConfigResponse;
			if (!response.ok) throw new Error(result.error ?? "无法保存发布自检配置。");
			setPublishConfig(result);
			setEndpoint(result.endpoint ?? contentSecurityEndpoints[0][0]);
			setThreshold(String(result.threshold ?? 60));
			setPublishSaved(true);
		} catch (cause) {
			setPublishFailed(cause instanceof Error ? cause.message : "无法保存发布自检配置。");
		} finally {
			setPublishSaving(false);
		}
	}

	const configured = data?.configured ?? false;
	const publishConfigured = publishConfig?.configured ?? false;
	const publishEndpointLabel = contentSecurityEndpoints.find(([value]) => value === publishConfig?.endpoint)?.[1] ?? "未设置";

	return (
		<div className="mx-auto flex w-full max-w-[61.25rem] flex-col px-4 py-7 pb-14 sm:px-[34px]">
			<header className="flex items-start justify-between gap-4">
				<div>
					<h1 className="font-serif text-[26px] leading-tight tracking-[0.02em] text-foreground">设置</h1>
					<p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
						本机配置与发布自检。密钥与 AccessKey 只由服务端读取，不写入作品数据。
					</p>
				</div>
				<Button
					variant="outline"
					onClick={() => {
						void load();
						void loadPublish();
					}}
					disabled={loading}
				>
					<RefreshCw size={14} aria-hidden="true" /> 重新检查
				</Button>
			</header>

			<div className="mt-[18px] flex gap-1 border-b border-border" role="tablist" aria-label="设置分区">
				<button
					type="button"
					role="tab"
					aria-selected={tab === "models"}
					onClick={() => chooseTab("models")}
					className={cn(
						"relative inline-flex h-10 items-center gap-[7px] px-3.5 text-[13px] whitespace-nowrap transition-colors",
						tab === "models"
							? "font-semibold text-primary after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:rounded-t-sm after:bg-primary"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					<KeyRound size={13} aria-hidden="true" />模型与密钥
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === "publish"}
					onClick={() => chooseTab("publish")}
					className={cn(
						"relative inline-flex h-10 items-center gap-[7px] px-3.5 text-[13px] whitespace-nowrap transition-colors",
						tab === "publish"
							? "font-semibold text-primary after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:rounded-t-sm after:bg-primary"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					<ShieldCheck size={13} aria-hidden="true" />发布自检
					{publishConfig && (
						<span
							className={cn(
								"inline-flex h-[18px] items-center rounded-full px-1.5 text-[10px] font-medium",
								publishConfigured ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
							)}
						>
							{publishConfigured ? "已配置" : "未配置"}
						</span>
					)}
				</button>
			</div>

			{tab === "models" ? (
				<div role="tabpanel" className="mt-5 flex flex-col gap-3.5">
					{failed && (
						<Alert variant="destructive">
							<AlertTriangle />
							<AlertTitle>配置读取失败</AlertTitle>
							<AlertDescription>{failed}</AlertDescription>
						</Alert>
					)}

					{loading && !data ? (
						<>
							<Skeleton className="h-[132px] rounded-lg" />
							<Skeleton className="h-[220px] rounded-lg" />
							<Skeleton className="h-[180px] rounded-lg" />
						</>
					) : data ? (
						<>
							<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
								<SectionHead icon={<CheckCircle2 size={14} aria-hidden="true" />} title="连接状态" hint="来自服务端环境变量与本机配置" />
								<div className="grid gap-2.5 sm:grid-cols-3">
									<StatTile label="计费模式" value={data.billingMode === "token-plan" ? "Token Plan 套餐" : "按量计费"} />
									<StatTile label="服务地域" value={`${data.region ?? "cn-beijing"} · ${configured ? "已配置" : "未配置"}`} />
									<StatTile label="连接状态" dot={configured ? "success" : "warning"} value={configured ? "已配置" : "未配置"} />
								</div>
								<div className="mt-2.5 flex items-center gap-2.5 rounded-[9px] bg-surface px-3 py-2.5 ring-1 ring-border ring-inset">
									<span className="inline-flex shrink-0 items-center gap-1.5 text-[10.5px] tracking-[0.08em] whitespace-nowrap text-muted-foreground/80">
										<KeyRound size={12} aria-hidden="true" />服务端点
									</span>
									<code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground">{data.baseURL}</code>
									<Button
										type="button"
										variant="outline"
										size="xs"
										onClick={() => void copyText("endpoint", data.baseURL ?? "")}
									>
										{copied === "endpoint" ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
										{copied === "endpoint" ? "已复制" : "复制"}
									</Button>
								</div>
							</section>

							<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
								<SectionHead icon={<KeyRound size={14} aria-hidden="true" />} title="模型配置" hint="保存后立即生效，用于后续 AI 调用" />
								<form onSubmit={save} className="flex flex-col gap-3">
									<label className="flex flex-col gap-1.5">
										<span className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
											API Key <small className="font-normal text-muted-foreground/80">仅保存在服务端，留空表示不修改</small>
										</span>
										<span className="relative block">
											<KeyRound size={13} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground/70" />
											<Input
												id="api-key"
												type="password"
												autoComplete="new-password"
												className="pl-8 font-mono text-[13px]"
												value={apiKey}
												onChange={(event) => setApiKey(event.target.value)}
												placeholder="留空则保留当前密钥"
											/>
										</span>
										<span className="text-[11px] leading-relaxed text-muted-foreground">密钥仅保存在本机服务端，留空不会修改现有密钥；页面不会回显已保存的密钥。</span>
									</label>
									<div className="grid gap-3 sm:grid-cols-2">
										<label className="flex flex-col gap-1.5">
											<span className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
												正文模型 <small className="font-normal text-muted-foreground/80">章节正文与改写</small>
											</span>
											<select id="writing-model" value={writingModel} onChange={(event) => setWritingModel(event.target.value)} className={selectClass}>
												{Object.entries(data.models ?? {}).map(([modelId, model]) => (
													<option key={modelId} value={modelId}>
														{model.name}{data.writingModel === modelId ? "（当前）" : ""}
													</option>
												))}
											</select>
										</label>
										<label className="flex flex-col gap-1.5">
											<span className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
												提取模型 <small className="font-normal text-muted-foreground/80">人物、事件与史料提取</small>
											</span>
											<select id="fast-model" value={fastModel} onChange={(event) => setFastModel(event.target.value)} className={selectClass}>
												{Object.entries(data.models ?? {}).map(([modelId, model]) => (
													<option key={modelId} value={modelId}>
														{model.name}{data.fastModel === modelId ? "（当前）" : ""}
													</option>
												))}
											</select>
										</label>
									</div>
									<div className="mt-0.5 flex items-center gap-2.5">
										<Button type="submit" size="sm" disabled={saving}>
											{saving ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} aria-hidden="true" />}
											{saving ? "保存中…" : "保存设置"}
										</Button>
										{saved && (
											<span role="status" className="inline-flex items-center gap-1.5 text-xs text-success">
												<CheckCircle2 size={13} aria-hidden="true" />已保存
											</span>
										)}
									</div>
								</form>
							</section>

							<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
								<SectionHead icon={<ScrollText size={14} aria-hidden="true" />} title="模型目录" hint="价格单位：元 / 百万 Token（输入 · 输出）" />
								<div className="overflow-x-auto">
									<table className="w-full border-collapse text-[12.5px]">
										<thead>
											<tr>
												<th className="border-b border-border px-2.5 py-2 text-left text-[10.5px] font-medium tracking-[0.06em] whitespace-nowrap text-muted-foreground/80">模型</th>
												<th className="border-b border-border px-2.5 py-2 text-left text-[10.5px] font-medium tracking-[0.06em] whitespace-nowrap text-muted-foreground/80">用途</th>
												<th className="border-b border-border px-2.5 py-2 text-left text-[10.5px] font-medium tracking-[0.06em] whitespace-nowrap text-muted-foreground/80">输入</th>
												<th className="border-b border-border px-2.5 py-2 text-left text-[10.5px] font-medium tracking-[0.06em] whitespace-nowrap text-muted-foreground/80">输出</th>
												<th className="border-b border-border px-2.5 py-2 text-right text-[10.5px] font-medium tracking-[0.06em] whitespace-nowrap text-muted-foreground/80">角色</th>
											</tr>
										</thead>
										<tbody>
											{Object.entries(data.models ?? {}).map(([id, model]) => (
												<tr key={id} className="border-b border-border/60 transition-colors last:border-b-0 hover:bg-secondary/25">
													<td className="px-2.5 py-2.5 align-middle font-serif text-[13px] text-foreground">{model.name}</td>
													<td className="px-2.5 py-2.5 align-middle text-muted-foreground">{model.role}</td>
													<td className="px-2.5 py-2.5 align-middle font-mono text-[11.5px] text-muted-foreground">{Number(model.inputPricePerMillion).toFixed(2)}</td>
													<td className="px-2.5 py-2.5 align-middle font-mono text-[11.5px] text-muted-foreground">{Number(model.outputPricePerMillion).toFixed(2)}</td>
													<td className="px-2.5 py-2.5 text-right align-middle">
														{data.writingModel === id && <Badge variant="success">正文</Badge>}
														{data.fastModel === id && <Badge variant="outline">提取</Badge>}
														{data.writingModel !== id && data.fastModel !== id && <Badge variant="secondary">未启用</Badge>}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
								<p className="mt-2.5 text-[11px] leading-[1.65] text-muted-foreground/80">
									价格以阿里云百炼公开价目为参考，实际单价、促销与套餐 Credits 以控制台账单为准。修改正文模型或提取模型后，请先点击「保存设置」。
									{data.billingMode === "token-plan" && " 套餐模式下不折算人民币费用。"}
								</p>
							</section>
						</>
					) : null}
				</div>
			) : (
				<div role="tabpanel" className="mt-5 flex flex-col gap-3.5">
					<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
						<div className="flex items-start justify-between gap-3.5">
							<div className="flex items-center gap-2.5">
								<span className="grid size-[34px] shrink-0 place-items-center rounded-[9px] bg-primary/10 text-primary ring-1 ring-primary/25 ring-inset">
									<ShieldCheck size={16} aria-hidden="true" />
								</span>
								<div>
									<h3 className="font-serif text-base font-semibold text-foreground">阿里云内容安全 · 发布自检</h3>
									<p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
										发布前检查正文的 AIGC 风险；疑似度达到阈值的章节会被标记，处理后才能提交发布。
									</p>
								</div>
							</div>
							{publishConfigured ? (
								<Badge variant="success" className="h-5 shrink-0 gap-1.5">
									<span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-current" />
									已配置
								</Badge>
							) : (
								<Badge variant="outline" className="h-5 shrink-0">未配置</Badge>
							)}
						</div>

						<div className="mt-3.5 flex items-start gap-2.5 rounded-[9px] bg-[color-mix(in_oklab,var(--amber)_14%,var(--surface))] px-3 py-2.5 text-[11.5px] leading-[1.65] text-foreground ring-1 ring-[color-mix(in_oklab,var(--amber)_25%,transparent)] ring-inset">
							<AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--amber)]" />
							<span>AccessKey 必须由服务端环境变量提供，保存表单不会写入密钥。未配置 AccessKey 时，发布视图仍可复制与导出，但不能运行自检或标记发布。</span>
						</div>

						<div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-[9px] bg-surface-sunken/60 px-3 py-2.5 font-mono text-[11px] break-all text-foreground ring-1 ring-border ring-inset">
							<span>{contentSecurityEnvNames}</span>
							<button
								type="button"
								onClick={() => void copyText("env-names", contentSecurityEnvNames)}
								className="ml-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-surface px-2 font-sans text-[11px] text-muted-foreground ring-1 ring-border ring-inset transition-colors hover:text-primary hover:ring-primary/40"
							>
								{copied === "env-names" ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
								{copied === "env-names" ? "已复制" : "复制变量名"}
							</button>
						</div>

						{publishFailed && (
							<Alert variant="destructive" className="mt-3">
								<AlertTriangle />
								<AlertDescription>{publishFailed}</AlertDescription>
							</Alert>
						)}

						<form onSubmit={savePublishConfig} className="mt-3.5 flex flex-col">
							<div className="grid gap-3 sm:grid-cols-2">
								<label className="flex flex-col gap-1.5">
									<span className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
										接入点 <small className="font-normal text-muted-foreground/80">选择离你最近的绿网接入地域</small>
									</span>
									<select
										id="content-security-endpoint"
										value={endpoint}
										onChange={(event) => setEndpoint(event.target.value)}
										className={selectClass}
									>
										{contentSecurityEndpoints.map(([value, label]) => (
											<option key={value} value={value}>{label} · {value}</option>
										))}
									</select>
								</label>
								<label className="flex flex-col gap-1.5">
									<span className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
										未通过阈值（疑似度 %） <small className="font-normal text-muted-foreground/80">达到或超过即判为未通过</small>
									</span>
									<span className="relative block">
										<Input
											id="content-security-threshold"
											type="number"
											min={1}
											max={100}
											value={threshold}
											onChange={(event) => setThreshold(event.target.value)}
											className="pr-8 tabular-nums"
										/>
										<span className="pointer-events-none absolute inset-y-0 right-2.5 grid place-items-center text-[11px] text-muted-foreground">%</span>
									</span>
								</label>
							</div>
							<div className="mt-3.5 flex items-center gap-2.5">
								<Button type="submit" size="sm" disabled={publishSaving}>
									{publishSaving ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} aria-hidden="true" />}
									{publishSaving ? "保存中…" : "保存发布自检配置"}
								</Button>
								{publishSaved && (
									<span role="status" className="inline-flex items-center gap-1.5 text-xs text-success">
										<CheckCircle2 size={13} aria-hidden="true" />配置已保存
									</span>
								)}
							</div>
							<p className="mt-2.5 text-[11px] leading-[1.65] text-muted-foreground/80">
								未在环境变量中提供 AccessKey 时，发布视图仍可复制与导出，但不能运行自检或标记发布。
								判定规则：仅当检测服务返回「疑似」且疑似度 ≥ 阈值时，章节才标记为未通过。阈值越低越严格；建议保持在 70–90 之间。
							</p>
						</form>
					</section>

					<section className="rounded-lg border border-border bg-card px-5 py-[18px] shadow-xs">
						<SectionHead icon={<CheckCircle2 size={14} aria-hidden="true" />} title="当前检查状态" hint="以已保存的发布自检配置为准" />
						<div className="grid gap-2.5 sm:grid-cols-3">
							<StatTile label="检测服务" dot={publishConfigured ? "success" : "warning"} value={publishConfigured ? "已配置" : "未配置"} />
							<StatTile label="接入点" value={publishEndpointLabel} />
							<StatTile label="未通过阈值" value={publishConfig?.threshold != null ? `${publishConfig.threshold}%` : "—"} />
						</div>
					</section>
				</div>
			)}
		</div>
	);
}
