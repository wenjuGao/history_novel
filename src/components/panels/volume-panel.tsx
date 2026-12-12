"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { freedoms, ranks, volumeRanges, type VolumePlan } from "@/lib/volume-plan"
import type { PlotEvent } from "@/lib/plot-events"

type Props = {
	plan: VolumePlan
	busy: boolean
	setPlan: (value: VolumePlan) => void
	direction: string
	people: { id: string; name: string }[]
	events: PlotEvent[]
}

export function VolumePanel({ plan, setPlan, busy, direction, people, events }: Props) {
	const [focus, setFocus] = useState(0)
	const [query, setQuery] = useState("")
	const ranges = volumeRanges(plan.volumes)
	const linked = plan.volumes[focus]?.materials ?? []
	const text = ranges[focus]?.goal || direction
	const terms = new Set(Array.from(text, (_, i) => text.slice(i, i + 2)).filter((word) => /^[\p{L}]{2}$/u.test(word)))
	const items = [
		...people.map((p) => ({ id: p.id, title: "人物 · " + p.name, keywords: p.name })),
		...events.flatMap((e) =>
			e.id ? [{ id: e.id, title: "事件 · " + e.title, keywords: [e.title, e.region, ...e.participants.map((p) => p.name)].join(" ") }] : [],
		),
	]
	const results = items
		.filter((item) => item.keywords.includes(query.trim()))
		.map((item) => ({
			...item,
			hits: [...terms].filter((term) => item.keywords.includes(term)),
		}))
		.sort((a, b) => Number(linked.includes(b.id)) - Number(linked.includes(a.id)) || b.hits.length - a.hits.length)
		.slice(0, query ? 40 : 5 + linked.length)

	function update(change: Partial<VolumePlan>) {
		setPlan({ ...plan, ...change })
	}

	return (
		<fieldset disabled={busy} className="grid min-w-0 gap-3 rounded-lg border p-4 text-sm">
			<div className="flex items-center justify-between gap-2">
				<h2 className="font-serif text-lg">分卷目标与素材</h2>
				<select
					aria-label="创作自由度"
					className="rounded border bg-background p-1"
					value={plan.mode}
					onChange={(e) => update({ mode: e.target.value as VolumePlan["mode"] })}
				>
					{freedoms.map((mode) => (
						<option key={mode}>{mode}</option>
					))}
				</select>
			</div>
			<p className="text-xs text-muted-foreground">
				{plan.automatic ? "这是按篇幅准备的初稿，可直接使用或修改。" : "可以跳过分卷。"}勾选素材可关联到当前卷，分级对全书生效。
			</p>
			{plan.volumes.map((v, i) => (
				<div key={i} className="flex flex-wrap items-center gap-2">
					<Button type="button" variant={i === focus ? "secondary" : "ghost"} size="xs" title="选择本卷素材" onClick={() => setFocus(i)}>
						卷 {i + 1}
					</Button>
					<Input
						className="min-w-32 flex-1"
						aria-label={`第${i + 1}卷目标`}
						placeholder="本卷目标、人物与转折"
						value={v.goal}
						maxLength={300}
						onFocus={() => setFocus(i)}
						onChange={(e) => update({ volumes: plan.volumes.map((item, j) => (i === j ? { ...item, goal: e.target.value } : item)) })}
					/>
					<Input
						className="w-20"
						type="number"
						min={1}
						max={1000}
						aria-label={`第${i + 1}卷章数`}
						value={v.chapters || ""}
						onChange={(e) =>
							update({ volumes: plan.volumes.map((item, j) => (i === j ? { ...item, chapters: Number(e.target.value) } : item)) })
						}
					/>
					<span>章</span>
					<Button
						size="xs"
						variant="ghost"
						onClick={() => {
							setFocus(0)
							update({ volumes: plan.volumes.filter((_, j) => i !== j) })
						}}
					>
						移除
					</Button>
				</div>
			))}
			<div className="flex items-center gap-3">
				<Button
					size="sm"
					variant="outline"
					disabled={ranges.length >= 60}
					onClick={() => {
						setFocus(ranges.length)
						update({ volumes: [...plan.volumes, { goal: "", chapters: 10 }] })
					}}
				>
					增加一卷
				</Button>
				{ranges.length > 0 && <span>共 {ranges.at(-1)?.to} 章</span>}
			</div>
			{items.length > 0 && (
				<details>
					<summary className="cursor-pointer">
						人物与事件 · {ranges.length ? `卷 ${focus + 1} 已关联 ${linked.length} 项` : "按故事目标匹配"}
					</summary>
					<div className="mt-3 grid gap-2">
						{ranges.length > 0 && (
							<select
								className="rounded border bg-background p-2"
								aria-label="推荐取材的分卷"
								value={focus}
								onChange={(e) => setFocus(Number(e.target.value))}
							>
								{ranges.map((v, i) => (
									<option key={i} value={i}>
										第 {i + 1} 卷 · 第 {v.from}—{v.to} 章
									</option>
								))}
							</select>
						)}
						<Input placeholder="搜索已选人物或已核对事件" value={query} onChange={(e) => setQuery(e.target.value)} />
						<p className="text-xs text-muted-foreground">优先显示名称、地点或参与人匹配的素材。未分级时按关联素材处理。</p>
						{results.map((item) => (
							<div key={item.id} className="flex items-center gap-2">
								{ranges.length > 0 && (
									<input
										type="checkbox"
										aria-label={"关联到本卷 " + item.title}
										checked={linked.includes(item.id)}
										onChange={(e) =>
											update({
												volumes: plan.volumes.map((v, i) =>
													i === focus ? { ...v, materials: e.target.checked ? [...linked, item.id] : linked.filter((id) => id !== item.id) } : v,
												),
											})
										}
									/>
								)}
								<span className="flex-1">
									{item.title} {item.hits.length ? `（匹配“${item.hits[0]}”）` : ""}
								</span>
								<select
									aria-label={"分级 " + item.title}
									value={plan.levels[item.id] ?? "关联"}
									className="rounded border bg-background p-1"
									onChange={(e) => update({ levels: { ...plan.levels, [item.id]: e.target.value as (typeof ranks)[number] } })}
								>
									{ranks.map((rank) => (
										<option key={rank}>{rank}</option>
									))}
								</select>
							</div>
						))}
					</div>
				</details>
			)}
		</fieldset>
	)
}
