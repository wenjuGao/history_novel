import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { adoptedEvidenceEvents, proposalBrief, outlineEvidence, readVolumes } from "@/lib/plot-events"
import { isLoopbackRequest, isSameOriginLoopback } from "@/lib/security"
import { readStoryArc, saveStoryArc, type ArcNode } from "@/lib/story-arc"

import { validVolumes, type Volume } from "@/lib/volume-plan"
import { selectedProposalDirection } from "@/lib/plot-proposals"

type Context = { params: Promise<{ id: string }> }

function projectPeople(projectId: string) {
	return db.prepare("SELECT id, name FROM characters WHERE project_id = ? AND selected = 1 ORDER BY name").all(projectId) as Array<{
		id: string
		name: string
	}>
}

export async function GET(request: NextRequest, { params }: Context) {
	if (!isLoopbackRequest(request)) return NextResponse.json({ error: "仅允许本机访问。" }, { status: 403 })
	const { id } = await params
	if (!db.prepare("SELECT 1 FROM projects WHERE id = ?").get(id)) return NextResponse.json({ error: "作品不存在。" }, { status: 404 })
	return NextResponse.json(
		{
			arc: readStoryArc(id),
			plan: readVolumes(id),
			direction: selectedProposalDirection(id)?.mainLine ?? "",
			events: adoptedEvidenceEvents(id),
			people: projectPeople(id),
			draft: { brief: proposalBrief(id), eventIds: outlineEvidence(id).map(({ event }) => event.id) },
		},
		{ headers: { "cache-control": "no-store" } },
	)
}

export async function PUT(request: NextRequest, { params }: Context) {
	if (!isSameOriginLoopback(request)) return NextResponse.json({ error: "请求来源无效。" }, { status: 403 })
	const { id } = await params
	if (!db.prepare("SELECT 1 FROM projects WHERE id = ?").get(id)) return NextResponse.json({ error: "作品不存在。" }, { status: 404 })
	const body = await request.json().catch(() => null)
	const combined = body?.action === "confirm"
	let writePlan: (() => ReturnType<typeof readVolumes> | null) | undefined
	if (combined || body?.action === "volumes") {
		const plan = body.plan
		const ids = new Set([...projectPeople(id), ...adoptedEvidenceEvents(id)].map((item) => item.id))
		if (
			!validVolumes(plan) ||
			Object.keys(plan.levels).some((key) => !ids.has(key)) ||
			plan.volumes.some((v: Volume) => v.materials?.some((key) => !ids.has(key)))
		) {
			return NextResponse.json({ error: "请核对素材和每卷目标，章数应为正整数，全书最多 1000 章。" }, { status: 400 })
		}
		writePlan = () => {
			if (readVolumes(id).revision !== plan.revision) return null
			const content = JSON.stringify({
				mode: plan.mode,
				volumes: plan.volumes.map(({ goal, chapters, materials }: Volume) => ({
					goal,
					chapters,
					materials: materials ? [...new Set(materials)] : undefined,
				})),
				levels: plan.levels,
			})
			db.prepare("INSERT OR REPLACE INTO volume_plans (project_id,revision,content) VALUES (?,?,?)").run(id, plan.revision + 1, content)
			return readVolumes(id)
		}
		if (!combined) {
			const saved = db.transaction(writePlan).immediate()
			return saved ? NextResponse.json({ plan: saved }) : NextResponse.json({ error: "规划已更新，请刷新后再编辑。" }, { status: 409 })
		}
	}
	if (
		!body ||
		!Number.isSafeInteger(body.version) ||
		typeof body.brief !== "string" ||
		body.brief.length > 2000 ||
		!Array.isArray(body.nodes) ||
		(!combined && body.nodes.length < 1) ||
		body.nodes.length > 60
	) {
		return NextResponse.json({ error: "请填写故事脉络，最多 60 个节点、2000 字创作设想。" }, { status: 400 })
	}
	const events = new Set(adoptedEvidenceEvents(id).map((event) => event.id))
	const people = new Set(projectPeople(id).map((person) => person.id))
	const ids = new Set<string>()
	const nodes: ArcNode[] = []
	for (const node of body.nodes) {
		if (
			!node ||
			typeof node.id !== "string" ||
			!/^[a-z0-9-]{1,80}$/.test(node.id) ||
			ids.has(node.id) ||
			(node.eventId !== null && !events.has(node.eventId)) ||
			typeof node.title !== "string" ||
			!node.title.trim() ||
			node.title.length > 160 ||
			typeof node.connection !== "string" ||
			node.connection.length > 1000 ||
			!Array.isArray(node.personIds) ||
			node.personIds.length > 12 ||
			node.personIds.some((person: string) => !people.has(person))
		) {
			return NextResponse.json({ error: "脉络含无效、未采用或尚待复核的事件，或含未选入作品的人物。" }, { status: 400 })
		}
		ids.add(node.id)
		nodes.push({
			id: node.id,
			eventId: node.eventId,
			title: node.title.trim(),
			connection: node.connection.trim(),
			personIds: [...new Set<string>(node.personIds)],
		})
	}
	const saved = db
		.transaction(() => {
			if ((readStoryArc(id)?.version ?? 0) !== body.version) return null
			const plan = writePlan?.()
			if (plan === null) return null
			const arc = saveStoryArc(id, body.version, body.brief.trim(), nodes)
			if (!arc) throw new Error("脉络版本冲突")
			return { arc, plan }
		})
		.immediate()
	if (!saved) return NextResponse.json({ error: "分卷或脉络已更新，请刷新后再确认。" }, { status: 409 })
	return NextResponse.json(saved)
}
