"use client"

import { useEffect, useState } from "react"
import { VolumePanel } from "@/components/panels/volume-panel"
import type { VolumePlan } from "@/lib/volume-plan"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { PlotEvent } from "@/lib/plot-events"
import type { ArcNode, StoryArc } from "@/lib/story-arc"

type ArcData = {
	plan: VolumePlan
	direction: string
	arc: StoryArc | null
	events: PlotEvent[]
	people: Array<{ id: string; name: string }>
	draft: { brief: string; eventIds: string[] }
	error?: string
}

export function StoryArcPage({ styleDirty = false }: { styleDirty?: boolean }) {
	const { projectId } = useParams<{ projectId: string }>()
	const router = useRouter()
	const [data, setData] = useState<ArcData>()
	const [brief, setBrief] = useState("")
	const [nodes, setNodes] = useState<ArcNode[]>([])
	const [filter, setFilter] = useState("")
	const [eventId, setEventId] = useState("")
	const [feedback, setFeedback] = useState("")
	const [busy, setBusy] = useState(false)
	const base = `/projects/${projectId}/setup`
	const url = `/api/projects/${projectId}/arc`

	useEffect(() => {
		const controller = new AbortController()
		void fetch(url, { signal: controller.signal })
			.then(async (response) => {
				const payload = (await response.json()) as ArcData
				if (!response.ok) throw new Error(payload.error)
				const key = url + "/draft/" + payload.plan.revision + "-" + (payload.arc?.version ?? 0)
				let draft: { plan: VolumePlan; brief: string; nodes: ArcNode[] } | null = null
				try {
					draft = JSON.parse(sessionStorage.getItem(key) || "null")
				} catch {}
				setData({ ...payload, plan: draft?.plan ?? payload.plan })
				setBrief(draft?.brief ?? payload.arc?.brief ?? (payload.direction || payload.draft.brief).slice(0, 2000))
				setNodes(draft?.nodes ?? payload.arc?.nodes ?? [])
			})
			.catch((cause: Error) => {
				if (!controller.signal.aborted) setFeedback(cause.message || "无法加载故事脉络。")
			})
		return () => controller.abort()
	}, [url])

	const draftKey = url + "/draft/" + data?.plan.revision + "-" + (data?.arc?.version ?? 0)
	useEffect(() => {
		if (!data) return
		try {
			sessionStorage.setItem(draftKey, JSON.stringify({ plan: data.plan, brief, nodes }))
		} catch {}
	}, [draftKey, data, brief, nodes])

	function fromEvent(event: PlotEvent): ArcNode {
		const available = new Set(data?.people.map((person) => person.id))
		return {
			id: crypto.randomUUID(),
			eventId: event.id,
			title: event.title,
			connection: "",
			personIds: event.participants.filter((person) => available.has(person.id)).map((person) => person.id),
		}
	}

	async function confirm() {
		setBusy(true)
		setFeedback("")
		try {
			const valid = new Set([...(data?.people ?? []), ...(data?.events ?? [])].map((item) => item.id))
			const plan = data && {
				...data.plan,
				levels: Object.fromEntries(Object.entries(data.plan.levels).filter(([key]) => valid.has(key))),
				volumes: data.plan.volumes.map((v) => ({ ...v, materials: v.materials?.filter((key) => valid.has(key)) })),
			}
			const response = await fetch(url, {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ action: "confirm", plan, version: data?.arc?.version ?? 0, brief, nodes }),
			})
			const result = (await response.json()) as { arc?: StoryArc; error?: string }
			const arc = result.arc
			if (!response.ok || !arc) throw new Error(result.error || "无法确认故事脉络。")
			try {
				sessionStorage.removeItem(draftKey)
			} catch {
				/* 浏览器可能禁用存储 */
			}
			router.push(base + "/outline")
		} catch (cause) {
			setFeedback(cause instanceof Error ? cause.message : "无法确认故事脉络。")
		} finally {
			setBusy(false)
		}
	}

	function update(id: string, patch: Partial<ArcNode>) {
		setNodes((current) => current.map((node) => (node.id === id ? { ...node, ...patch } : node)))
	}

	const events = (data?.events ?? []).filter((event) =>
		[event.title, ...event.participants.map((person) => person.name)].some((term) => term.includes(filter.trim())),
	)
	const chosen = new Set(nodes.map((node) => node.eventId))
	const cast = new Set(nodes.length ? nodes.flatMap((node) => node.personIds) : data?.people.map((person) => person.id))
	const related = events
		.flatMap((event) => {
			if (chosen.has(event.id)) return []
			const connected = event.participants.filter((person) => cast.has(person.id))
			return connected.length ? [{ event, connected }] : []
		})
		.sort((a, b) => b.connected.length - a.connected.length)
		.slice(0, 5)
	const selectedEvent = events.find((event) => event.id === eventId)

	return (
		<div className="mx-auto grid w-full max-w-5xl gap-6 px-3 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
			<aside className="flex flex-col gap-3">
				<h2 className="font-serif text-xl">按需添加素材</h2>
				<p className="text-xs leading-6 text-muted-foreground">可直接按分卷规划章节。需要控制讲述顺序时，再添加历史事件或虚构桥段。</p>
				<Link className="text-sm underline" href={base + "/people"}>
					查看人物与关系
				</Link>
				<Input aria-label="筛选已核对事件" placeholder="按事件或人物筛选" value={filter} onChange={(event) => setFilter(event.target.value)} />
				<select
					className="w-full rounded-md border border-input bg-background p-2 text-sm"
					aria-label="已核对事件"
					value={eventId}
					onChange={(event) => setEventId(event.target.value)}
				>
					<option value="">选择已核对事件</option>
					{events.map((event) => (
						<option key={event.id} value={event.id ?? ""}>
							{event.start} 年 · {event.title}
						</option>
					))}
				</select>
				{selectedEvent && (
					<details className="text-sm text-muted-foreground">
						<summary>查看出处与原文</summary>
						<p className="mt-2">{selectedEvent.documentTitle}</p>
						<p>{selectedEvent.evidence}</p>
					</details>
				)}
				<Button
					variant="outline"
					disabled={busy || nodes.length >= 60 || !selectedEvent}
					onClick={() => {
						if (selectedEvent) setNodes((current) => [...current, fromEvent(selectedEvent)])
					}}
				>
					加入脉络
				</Button>
				{related.length > 0 && (
					<section className="grid gap-2">
						<h3 className="text-sm font-medium">与出场人物有关</h3>
						{related.map(({ event, connected }) => (
							<button
								type="button"
								key={event.id}
								className="grid gap-0.5 rounded-md border border-border bg-card p-2 text-left text-sm"
								onClick={() => setEventId(event.id ?? "")}
							>
								<span>{event.title}</span>
								<span className="text-xs text-muted-foreground">参与人物 {connected.map((person) => person.name).join("、")}</span>
							</button>
						))}
					</section>
				)}
				<Link className="text-sm underline underline-offset-4" href={`${base}/events`}>
					前往事件页核对史料
				</Link>
			</aside>
			<section className="flex flex-col gap-3">
				<h2 className="font-serif text-xl">故事脉络</h2>
				<p className="text-sm text-muted-foreground">
					{data?.arc ? `已确认第 ${data.arc.version} 版` : "分卷决定各阶段的目标与篇幅。下方节点可选，用来指定事件顺序与因果。最后统一确认。"}
				</p>
				{data && (
					<VolumePanel
						plan={data.plan}
						setPlan={(plan) => setData({ ...data, plan })}
						busy={busy}
						direction={data.direction}
						events={data.events}
						people={data.people}
					/>
				)}
				<label htmlFor="arc-brief" className="text-sm">
					故事主线与走向
				</label>
				<Textarea id="arc-brief" value={brief} maxLength={2000} onChange={(event) => setBrief(event.target.value)} />
				{data && !data.arc && !nodes.length && data.draft.eventIds.length > 0 && (
					<Button
						variant="outline"
						className="self-start"
						onClick={() => {
							setBrief(data.draft.brief)
							setNodes(
								data.draft.eventIds.flatMap((id) => {
									const event = data.events.find((item) => item.id === id)
									return event ? [fromEvent(event)] : []
								}),
							)
						}}
					>
						从现有取材导入待确认草稿
					</Button>
				)}
				<ol className="space-y-3">
					{nodes.map((node, index) => (
						<li key={node.id} className="grid gap-2 rounded-md border border-border bg-card p-3">
							<div className="flex flex-wrap items-center gap-2 text-sm">
								<span>
									{index + 1} · {node.eventId ? (data?.events.find((event) => event.id === node.eventId)?.title ?? "史实需复核") : "虚构桥段"}
								</span>
								<Button
									variant="ghost"
									size="sm"
									disabled={!index || busy}
									onClick={() =>
										setNodes((current) => {
											const next = [...current]
											;[next[index - 1], next[index]] = [next[index], next[index - 1]]
											return next
										})
									}
								>
									上移
								</Button>
								<Button
									variant="ghost"
									size="sm"
									disabled={busy}
									onClick={() => setNodes((current) => current.filter((item) => item.id !== node.id))}
								>
									移除
								</Button>
							</div>
							<Input
								aria-label={`节点 ${index + 1} 标题`}
								value={node.title}
								maxLength={160}
								onChange={(event) => update(node.id, { title: event.target.value })}
							/>
							<Textarea
								aria-label={`节点 ${index + 1} 的因果或衔接`}
								placeholder="作者安排的因果或衔接，未见于史料的关系属于小说演绎"
								value={node.connection}
								maxLength={1000}
								onChange={(event) => update(node.id, { connection: event.target.value })}
							/>
							<details>
								<summary className="text-sm">本节点人物 · {node.personIds.length}</summary>
								<div className="mt-2 flex flex-wrap gap-2">
									{data?.people.map((person) => (
										<label className="flex items-center gap-1 text-sm" key={person.id}>
											<input
												type="checkbox"
												checked={node.personIds.includes(person.id)}
												disabled={node.personIds.length >= 12 && !node.personIds.includes(person.id)}
												onChange={(event) =>
													update(node.id, {
														personIds: event.target.checked ? [...node.personIds, person.id] : node.personIds.filter((id) => id !== person.id),
													})
												}
											/>
											{person.name}
										</label>
									))}
									{!data?.people.length && (
										<Link className="underline" href={`${base}/people`}>
											先选择出场人物
										</Link>
									)}
								</div>
							</details>
						</li>
					))}
				</ol>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						variant="outline"
						disabled={!data || busy || nodes.length >= 60}
						onClick={() =>
							setNodes((current) => [...current, { id: crypto.randomUUID(), eventId: null, title: "", connection: "", personIds: [] }])
						}
					>
						添加虚构桥段
					</Button>
					<Button disabled={styleDirty || !data || busy || nodes.some((node) => !node.title.trim())} onClick={() => void confirm()}>
						{busy ? "确认中…" : "确认故事脉络并规划章节 →"}
					</Button>
					<Link className="text-sm underline underline-offset-4" href={`${base}/persons`}>
						人物设定
					</Link>
				</div>
				<p role="status" className="text-sm text-muted-foreground">
					{feedback ||
						(styleDirty ? "请先应用或撤销上方风格修改。" : nodes.some((node) => !node.title.trim()) ? "请补齐节点标题或删除空节点。" : "")}
				</p>
			</section>
		</div>
	)
}
