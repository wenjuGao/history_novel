"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";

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

export function SettingsPanel() {
	const router = useRouter();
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
	}, []);

	async function save(event: React.FormEvent<HTMLFormElement>) {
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

	async function savePublishConfig(event: React.FormEvent<HTMLFormElement>) {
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

	return (
		<div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6 px-6 py-8">
			<header className="flex items-start justify-between gap-4">
				<div>
					<h2 className="font-serif text-[18px] text-foreground">百炼调用配置</h2>
					<p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
						Key 只由本机服务端读取，不进入作品数据与导出；未配置时应用不发送任何外部请求。
					</p>
				</div>
				<Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
					<RefreshCw size={14} /> 重新检查
				</Button>
			</header>

			{failed && (
				<Alert variant="destructive">
					<AlertTriangle />
					<AlertTitle>配置读取失败</AlertTitle>
					<AlertDescription>{failed}</AlertDescription>
				</Alert>
			)}

			{loading ? (
				<div className="flex flex-col gap-2">
					<Skeleton className="h-10" />
					<Skeleton className="h-32" />
				</div>
			) : data ? (
				<section className="flex flex-col gap-4">
					<div className="grid gap-3 sm:grid-cols-2">
						<Stat label="计费模式" value={data.billingMode === "token-plan" ? "Token Plan 套餐" : "按量计费"} />
						<Stat label="地域" value={`${data.region ?? "cn-beijing"} · ${data.configured ? "已配置" : "未配置"}`} />
					</div>
					<div className="flex flex-col gap-1.5 rounded-md border border-border bg-surface px-3 py-2.5">
						<p className="flex items-center gap-1.5 text-[11px] tracking-wide text-muted-foreground uppercase">
							<KeyRound size={12} /> 服务端点
						</p>
						<code className="break-all font-mono text-[12px] text-foreground">{data.baseURL}</code>
					</div>

					<Separator />

					<form onSubmit={save} className="flex flex-col gap-4">
						<div className="flex flex-col gap-2">
							<Label htmlFor="api-key">API Key</Label>
							<Input id="api-key" type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="留空则保留当前密钥" />
							<p className="text-[11px] text-muted-foreground">密钥仅保存在本机服务端，留空不会修改现有密钥。</p>
						</div>
						<div className="grid gap-4 sm:grid-cols-2">
							{([
								["writing-model", "正文模型", writingModel, setWritingModel],
								["fast-model", "提取模型", fastModel, setFastModel],
							] as const).map(([id, label, value, setValue]) => (
								<div key={id} className="flex flex-col gap-2">
									<Label htmlFor={id}>{label}</Label>
									<select id={id} value={value} onChange={(event) => setValue(event.target.value)}
										className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring">
										{Object.entries(data.models ?? {}).map(([modelId, model]) => <option key={modelId} value={modelId}>{model.name}</option>)}
									</select>
								</div>
							))}
						</div>
						<div className="flex items-center gap-3">
							<Button type="submit" size="sm" disabled={saving}>{saving ? "保存中…" : "保存设置"}</Button>
							{saved && <span role="status" className="text-xs text-success">设置已保存</span>}
						</div>
					</form>

					<Separator />

					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>模型</TableHead>
								<TableHead>用途</TableHead>
								<TableHead>输入 / 输出 · 元/百万 Token</TableHead>
								<TableHead className="text-right">角色</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{Object.entries(data.models ?? {}).map(([id, model]) => (
								<TableRow key={id}>
									<TableCell className="font-serif text-[13px]">{model.name}</TableCell>
									<TableCell className="text-muted-foreground">{model.role}</TableCell>
									<TableCell className="font-mono text-[12px]">
										{model.inputPricePerMillion} / {model.outputPricePerMillion}
									</TableCell>
									<TableCell className="text-right">
										{data.writingModel === id && <Badge variant="success">正文</Badge>}{" "}
										{data.fastModel === id && <Badge variant="secondary">提取</Badge>}
										{data.writingModel !== id && data.fastModel !== id && <Badge variant="outline">未启用</Badge>}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>

					<p className="text-[11px] leading-relaxed text-muted-foreground">
						价格为文档查询日快照，实际单价、促销与套餐 Credits 以百炼控制台为准。
						{data.billingMode === "token-plan" && "套餐模式下不折算人民币费用。"}
					</p>

					<Separator />

					<form onSubmit={savePublishConfig} className="flex flex-col gap-4">
						<div className="flex items-start justify-between gap-3">
							<div>
								<h3 className="flex items-center gap-1.5 font-serif text-[15px] text-foreground">
									<ShieldCheck size={15} /> 发布自检 · 阿里云内容安全
								</h3>
								<p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
									投稿发布前按章节调用 AI 生成文本鉴别（TextModerationPlus · text_aigc_detector）；疑似度达到阈值即判为未通过。AccessKey 只从环境变量读取，本页仅保存接入点与阈值。
								</p>
							</div>
							<Badge variant={publishConfig?.configured ? "success" : "outline"}>
								{publishConfig?.configured ? "已配置" : "未配置"}
							</Badge>
						</div>
						{publishFailed && (
							<Alert variant="destructive">
								<AlertTriangle />
								<AlertDescription>{publishFailed}</AlertDescription>
							</Alert>
						)}
						<div className="flex flex-col gap-1 rounded-md border border-border bg-muted/40 px-3 py-2.5">
							<p className="text-[11px] leading-relaxed text-muted-foreground">
								在本机 <code className="font-mono text-foreground">.env.local</code> 中配置以下变量后重启服务生效；密钥不会写入页面、作品数据或本页配置文件。
							</p>
							<code className="break-all font-mono text-[11px] text-foreground">
								CONTENT_SECURITY_ACCESS_KEY_ID · CONTENT_SECURITY_ACCESS_KEY_SECRET
							</code>
						</div>
						<div className="grid gap-4 sm:grid-cols-2">
							<div className="flex flex-col gap-2">
								<Label htmlFor="content-security-endpoint">接入点</Label>
								<select
									id="content-security-endpoint"
									value={endpoint}
									onChange={(event) => setEndpoint(event.target.value)}
									className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
								>
									{contentSecurityEndpoints.map(([value, label]) => (
										<option key={value} value={value}>{label} · {value}</option>
									))}
								</select>
							</div>
							<div className="flex flex-col gap-2">
								<Label htmlFor="content-security-threshold">未通过阈值（疑似度 %）</Label>
								<Input
									id="content-security-threshold"
									type="number"
									min={1}
									max={100}
									value={threshold}
									onChange={(event) => setThreshold(event.target.value)}
								/>
							</div>
						</div>
						<div className="flex items-center gap-3">
							<Button type="submit" size="sm" disabled={publishSaving}>
								{publishSaving ? "保存中…" : "保存发布自检配置"}
							</Button>
							{publishSaved && <span role="status" className="text-xs text-success">配置已保存</span>}
						</div>
						<p className="text-[11px] leading-relaxed text-muted-foreground">
						未在环境变量中提供 AccessKey 时，发布视图仍可复制与导出，但不能运行自检或标记发布。
						</p>
					</form>
				</section>
			) : null}
		</div>
	);
}

function Stat({ label, value }: { label: string; value: string }) {
	return (
		<div className="flex flex-col gap-1 rounded-md border border-border bg-surface px-3 py-2.5">
			<span className="text-[11px] tracking-wide text-muted-foreground uppercase">{label}</span>
			<strong className="font-serif text-[14px] font-normal text-foreground">{value}</strong>
		</div>
	);
}
