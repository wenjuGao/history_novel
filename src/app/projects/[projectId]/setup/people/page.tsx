"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PersonProfilePanel } from "@/components/panels/person-profile-panel";
import { RelationArc, type ArcEdge } from "@/components/panels/relation-arc";
import { Button } from "@/components/ui/button";
import type { PlotEvent } from "@/lib/plot-events";
import { astronomicalToHistorical } from "@/lib/history-time";

type Person = { id: string; name: string; selected: number; match: boolean; source: string; evidence: string };
type Relation = { id: string; from: string; to: string; sourceId: string; label: string; evidence: string; start: number | null; end: number | null; reviewStatus: string };

export default function SelectPeoplePage() {
	const { projectId } = useParams<{ projectId: string }>();
	const [people, setPeople] = useState<Person[]>([]);
	const [relations, setRelations] = useState<Relation[]>([]);
	const [events, setEvents] = useState<PlotEvent[]>([]);
	const [focus, setFocus] = useState<string | null>(null);
	const [personId, setPersonId] = useState("");
	const [viaEvent, setViaEvent] = useState<string | null>(null);
	const [view, setView] = useState<"graph" | "events">("graph");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const url = `/api/projects/${projectId}`;
	const base = `/projects/${projectId}/setup`;

	useEffect(() => {
		const controller = new AbortController();
		void Promise.all([`${url}/setup`, `${url}/events`].map(async (endpoint) => {
			const response = await fetch(endpoint, { signal: controller.signal });
			const result = await response.json();
			if (!response.ok) throw new Error(result.error);
			return result;
		})).then(([setup, eventData]) => {
			setPeople(setup.people);
			setRelations(setup.relations);
			setEvents((eventData.events as PlotEvent[]).filter((event) => event.status === "adopted" && !event.needsReview));
		}).catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message || "无法载入候选人物。"); });
		return () => controller.abort();
	}, [url]);

	const person = people.find((item) => item.id === personId);
	const names = new Map(people.map((item) => [item.id, item.name]));
	const graph = relations.flatMap((relation): ArcEdge[] => {
		const from = names.get(relation.from);
		const to = names.get(relation.to);
		if (!from || !to) return [];
		return [{
			from, to, status: relation.reviewStatus === "confirmed" ? "adopted" : "pending",
			label: relation.label, evidence: relation.evidence, weight: 1, url: "", documentId: relation.sourceId,
			relationId: relation.id,
			startYear: relation.start === null ? null : astronomicalToHistorical(relation.start),
			endYear: relation.end === null ? null : astronomicalToHistorical(relation.end),
		}];
	});

	async function toggle(item: Person) {
		setBusy(true);
		setError("");
		try {
			const selected = !item.selected;
			const response = await fetch(`${url}/setup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "select", id: item.id, selected, eventId: viaEvent }) });
			const result = await response.json();
			if (!response.ok) throw new Error(result.error);
			setPeople((current) => current.map((value) => value.id === item.id ? { ...value, selected: Number(selected) } : value));
		} catch (cause) { setError(cause instanceof Error ? cause.message : "无法保存人物选择。"); }
		finally { setBusy(false); }
	}

	return (
		<div className="mx-auto grid w-full max-w-5xl gap-6 px-6 py-6 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
			<section className="grid content-start gap-3">
				<h1 className="font-serif text-2xl">人物库</h1>
				<details className="rounded border p-3 text-sm"><summary className="cursor-pointer">人物设定与性格</summary><PersonProfilePanel projectId={projectId} onChanged={()=>undefined}/></details>
				<div className="flex gap-2">
					<Button variant={view === "graph" ? "default" : "outline"} aria-pressed={view === "graph"} onClick={() => setView("graph")}>按关系找人</Button>
					<Button variant={view === "events" ? "default" : "outline"} aria-pressed={view === "events"} onClick={() => setView("events")}>按事件找人</Button>
				</div>
				{view === "graph" ? (
					<>
						<RelationArc nodes={people.map((item) => ({ name: item.name, characterId: item.id, selected: Boolean(item.selected), mentions: 0, deaths: 0, firstYear: null, lastYear: null, checkedEvents: events.filter((event) => event.participants.some((entry) => entry.id === item.id)).length }))} edges={graph} focus={focus} onFocusChange={(name) => {
							setFocus(name);
							setViaEvent(null);
							setPersonId(people.find((item) => item.name === name)?.id ?? "");
						}} adopting={null}
							note="点击人物查看资料。待核关系供查找线索，核对和采用请到人物设定页。" emptyHint="可从人物档案或已采用事件开始。" />
						<label className="grid gap-1 text-sm">人物档案
							<select className="rounded-md border border-input bg-background p-2" value={personId} onChange={(event) => {
								setPersonId(event.target.value);
								setViaEvent(null);
								setFocus(names.get(event.target.value) ?? null);
							}}><option value="">选择人物</option>{people.map((item) => <option key={item.id} value={item.id}>{item.name}{item.selected ? " · 已选" : ""}</option>)}</select>
						</label>
					</>
				) : events.map((event) => <details key={event.id} className="rounded-md border p-3">
					<summary>{event.title}</summary>
					{event.participants.map((item) => <Button className="mt-2 mr-2" key={item.id} variant="outline" size="sm" onClick={() => {
						setPersonId(item.id);
						setViaEvent(event.kind === "historical" ? event.id : null);
					}}>{item.name}{item.participation ? ` · ${item.participation}` : ""}</Button>)}
					{!event.participants.length && <p className="text-sm text-muted-foreground">暂未记录参与人物。</p>}
				</details>)}
				{!people.length && <Link className="text-sm underline" href={`${base}/persons`}>从史料添加候选人物</Link>}
			</section>
			<aside className="grid content-start gap-3">
				{person && <article className="grid gap-2 rounded-md border bg-card p-3 text-sm">
					<h2 className="font-serif text-lg">{person.name}</h2>
					<p>{person.source}</p><p className="text-muted-foreground">{person.evidence}</p>
					{relations.filter((edge) => edge.from === person.id || edge.to === person.id).map((edge) =>
						<details key={edge.id}><summary>{names.get(edge.from === person.id ? edge.to : edge.from)} · {edge.label} · {edge.reviewStatus === "confirmed" ? "已核对" : "待核对"}</summary><p>{edge.evidence}</p></details>)}
					<Button variant="outline" disabled={busy || (!person.selected && !person.match && !viaEvent)} onClick={() => void toggle(person)}>{person.selected ? "移出出场人物" : "加入出场人物"}</Button>
				</article>}
				<h2 className="font-serif text-lg">已选人物</h2>
				<p className="text-sm">{people.filter((item) => item.selected).map((item) => item.name).join("、") || "尚未选择人物"}</p>
				<Link className="text-sm underline underline-offset-4" href={`${base}/arc`}>进入故事脉络</Link>
				{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
			</aside>
		</div>
	);
}
