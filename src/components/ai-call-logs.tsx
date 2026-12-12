'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, RefreshCw, ScrollText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

const statuses = {
	running: ['调用中', 'bg-primary/10 text-primary'],
	success: ['成功', 'bg-success/10 text-success'],
	incomplete: ['未完成', 'bg-warning/10 text-warning'],
	failed: ['失败', 'bg-destructive/10 text-destructive'],
	unknown: ['状态未知', 'bg-muted text-muted-foreground'],
}
type Entry = {
	id: number
	projectName: string | null
	purpose: string
	detail: string | null
	model: string
	startedAt: number
	durationMs: number | null
	status: keyof typeof statuses
	requestId: string | null
	promptTokens: number | null
	completionTokens: number | null
	error: string | null
}
type List = {
	entries: Entry[]
	total: number
	pages: number
	purposes: string[]
	projects: { id: string; name: string }[]
}

function useLogs<T>(query: string) {
	const [data, setData] = useState<T | null>(null)
	const [error, setError] = useState('')
	const [revision, setRevision] = useState(0)
	useEffect(() => {
		const controller = new AbortController()
		const { signal } = controller
		setError('')
		setData(null)
		async function load() {
			try {
				const response = await fetch('/api/ai-logs?' + query, { cache: 'no-store', signal })
				const body = await response.json()
				if (!response.ok) throw new Error(body.error)
				if (!signal.aborted) setData(body)
			} catch (cause) {
				if (!signal.aborted) setError(cause instanceof Error ? cause.message : '日志加载失败。')
			}
		}
		void load()
		return () => controller.abort()
	}, [query, revision])
	return { data, error, refresh: () => setRevision(value => value + 1) }
}

function time(value: number) {
	return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

function duration(ms: number | null) {
	if (ms === null) return '—'
	return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} 秒`
}

function Status({ status }: Pick<Entry, 'status'>) {
	const [label, color] = statuses[status]
	return <span className={cn('w-fit shrink-0 rounded px-2 py-1 text-xs font-medium', color)}>{label}</span>
}

function messageText(content: string) {
	try {
		return JSON.stringify(JSON.parse(content), null, 2)
	} catch {
		return content
	}
}

function LogDetail({ id }: { id: number }) {
	type Parameters = { messages?: Array<{ role: string; content: string }> }
	const { data, error, refresh } = useLogs<Entry & { parameters: Parameters }>('id=' + id)
	const { messages, ...settings } = data?.parameters ?? {}
	const pre = 'rounded-md border bg-muted/40 p-3 font-mono text-xs leading-6 whitespace-pre-wrap break-all'
	return (
		<>
			<SheetHeader className="border-b px-5 pb-4 pr-12">
				<SheetTitle>{data?.purpose ?? '调用详情'}</SheetTitle>
				<SheetDescription>{data ? [data.projectName, data.detail, time(data.startedAt)].filter(Boolean).join(' · ') : '请求参数与调用状态'}</SheetDescription>
			</SheetHeader>
			<div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 text-sm">
				{error && <p role="alert" className="text-destructive">{error} <Button variant="outline" onClick={refresh}>重试</Button></p>}
				{!data && !error && <p>正在读取参数…</p>}
				{data && <>
					<div className="flex flex-wrap items-center gap-3">
						<Status status={data.status} />
						<span>{data.error}</span>
						{data.status === 'running' && <Button variant="outline" size="sm" onClick={refresh}>刷新状态</Button>}
					</div>
					<dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-[13px] [&_dt]:text-muted-foreground">
						<dt>模型</dt><dd>{data.model}</dd>
						<dt>耗时</dt><dd>{duration(data.durationMs)}</dd>
						<dt>输入 / 输出 Token</dt><dd>{data.promptTokens ?? '—'} / {data.completionTokens ?? '—'}</dd>
						<dt>请求 ID</dt><dd className="break-all font-mono">{data.requestId ?? '—'}</dd>
					</dl>
					<h3 className="font-medium">请求参数</h3>
					<pre className={pre}>{JSON.stringify(settings, null, 2)}</pre>
					{messages?.map(({ role, content }, index) => (
						<section key={index} className="space-y-2">
							<h3 className="font-medium">{role === 'system' ? '系统提示词' : '用户输入'} <span className="font-mono text-xs text-muted-foreground">messages[{index}] · {role}</span></h3>
							<pre className={pre}>{messageText(content)}</pre>
						</section>
					))}
					{messages && <details>
						<summary className="mb-2 cursor-pointer text-primary">查看完整请求 JSON</summary>
						<pre className={pre}>{JSON.stringify(data.parameters, null, 2)}</pre>
					</details>}
				</>}
			</div>
		</>
	)
}

const grid = 'md:grid md:grid-cols-[1.25fr_1fr_10rem_5rem_5rem_1rem] md:items-center md:gap-3'
const select = 'h-9 min-w-0 rounded-md border bg-card px-2 text-sm md:w-48'

export function AiCallLogs() {
	const [page, setPage] = useState(1)
	const [purpose, setPurpose] = useState('')
	const [project, setProject] = useState('')
	const [selected, setSelected] = useState<number | null>(null)
	const { data, error, refresh } = useLogs<List>(new URLSearchParams({ page: String(page), purpose, project }).toString())
	return (
		<div className="h-full overflow-y-auto overscroll-contain">
			<div className="mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-7 md:py-8">
				<header className="flex items-start justify-between gap-4">
					<div>
						<h1 className="font-serif text-xl">AI 调用日志</h1>
						<p className="mt-2 text-xs leading-5 text-muted-foreground">点击记录查看提示词和请求参数。日志仅保存在本机，可能包含正文和资料片段。</p>
					</div>
					<Button variant="outline" size="sm" onClick={refresh} disabled={!data && !error}><RefreshCw />刷新</Button>
				</header>
				<div className="grid grid-cols-2 gap-3 md:flex md:items-center">
					<select className={select} aria-label="按作品筛选" value={project} onChange={e => { setProject(e.target.value); setPage(1) }}>
						<option value="">全部作品与任务</option>
						<option value="global">非作品任务</option>
						{data?.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
					</select>
					<select className={select} aria-label="按用途筛选" value={purpose} onChange={e => { setPurpose(e.target.value); setPage(1) }}>
						<option value="">全部用途</option>
						{data?.purposes.map(p => <option key={p}>{p}</option>)}
					</select>
					{data && <span className="ml-auto hidden text-xs text-muted-foreground md:block">共 {data.total} 次调用</span>}
				</div>
				<div className="divide-y overflow-hidden rounded-lg border bg-card">
					<div className={cn(grid, 'hidden bg-muted/50 px-4 py-3 text-xs text-muted-foreground')}>
						<span>调用用途</span><span>模型</span><span>调用时间</span><span>耗时</span><span>状态</span>
					</div>
					{error && <p role="alert" className="p-6 text-sm text-destructive">{error}</p>}
					{!data && !error && <p role="status" className="p-8 text-center text-sm text-muted-foreground">正在加载日志…</p>}
					{data?.entries.length === 0 && <div className="flex flex-col items-center gap-3 px-4 py-16 text-sm text-muted-foreground">
						<ScrollText className="size-7" />
						{purpose || project ? '没有符合条件的调用记录' : '暂无调用记录，首次调用 AI 接口后会显示在这里。'}
					</div>}
					{data?.entries.map(entry => (
						<button key={entry.id} type="button" onClick={() => setSelected(entry.id)}
							className={cn(grid, 'flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left text-xs text-muted-foreground hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset')}>
							<span className="w-full min-w-0 space-y-1">
								<span className="block text-sm font-medium text-foreground">{entry.purpose}</span>
								<span className="block truncate">{[entry.projectName ?? '非作品任务', entry.detail].filter(Boolean).join(' · ')}</span>
							</span>
							<span className="w-full truncate font-mono">{entry.model}</span>
							<span className="tabular-nums">{time(entry.startedAt)}</span>
							<span>{duration(entry.durationMs)}</span>
							<Status status={entry.status} />
							<ChevronRight className="ml-auto size-4" />
						</button>
					))}
				</div>
				{data && (data.pages > 1 || page > 1) && <div className="flex items-center justify-end gap-3 text-xs">
					<Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
					{page} / {data.pages}
					<Button variant="outline" size="sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>下一页</Button>
				</div>}
			</div>
			<Sheet open={selected !== null} onOpenChange={open => { if (!open) setSelected(null) }}>
				<SheetContent className="w-full sm:w-[min(46rem,90vw)]">
					{selected !== null && <LogDetail id={selected} />}
				</SheetContent>
			</Sheet>
		</div>
	)
}
