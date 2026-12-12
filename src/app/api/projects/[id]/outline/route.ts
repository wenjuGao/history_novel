import { NextResponse, type NextRequest } from 'next/server'
import { getBailianConfiguration } from '@/lib/bailian'
import { billingMode } from '@/lib/bailian-endpoint.mjs'
import { localOutlinePlan } from '@/lib/auto-setup'
import { db } from '@/lib/db'
import { isLoopbackRequest, isSameOriginLoopback } from '@/lib/security'
import { buildGenerationContext, outlineEvidence, projectScope, readVolumes } from '@/lib/plot-events'
import { planProposalIssue, proposalGateReason, stampProposal } from '@/lib/proposal-binding'
import { activeReferenceSpec } from '@/lib/reference-spec'
import { commitPlan, parsePlan, PlanVersionError, readPlan, sha256, validPlan, type Chapter } from '@/lib/story-plan'
import { MAX_PLAN_CHAPTERS } from '@/lib/plan-limits'
import {
	generateOutline,
	generateOutlineGroup,
	mergeOutlinePlan,
	outlineBlockReason,
	outlineCapacity,
	outlineEstimate,
	outlineModelId,
	outlineSystemPrompt,
	OutlineError,
	unknownEvidenceIds,
	type OutlineBookFrame,
} from '@/lib/outline-generate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

type Context = { params: Promise<{ id: string }> }

function projectExists(projectId: string) {
	return Boolean(db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId))
}

export async function GET(request: NextRequest, context: Context) {
	if (!isLoopbackRequest(request)) return NextResponse.json({ error: '仅允许本机访问。' }, { status: 403 })
	const { id } = await context.params
	if (!projectExists(id)) return NextResponse.json({ error: '作品不存在。' }, { status: 404 })

	const configuration = getBailianConfiguration()
	const mode = billingMode(configuration?.baseURL ?? process.env.BAILIAN_BASE_URL)
	const evidence = outlineEvidence(id)
	const current = readPlan(id)
	const committed = current ? parsePlan(current) : null
	const reference = activeReferenceSpec(id)
	return NextResponse.json(
		{
			blocked: outlineBlockReason(id),
			// REQ-060：剧情调整后已保存章纲会失去有效绑定；这里回显过期原因，界面据此给出重新生成入口。
			proposalIssue: committed ? planProposalIssue(id, committed) : null,
			// 提案类拦截是「可绕过补齐」的：界面保留重新生成入口与跳转，范围/证据/规格类拦截才整块收起操作区。
			proposalBlocked: Boolean(proposalGateReason(id)),
			scope: projectScope(id),
			capacity: outlineCapacity(id),
			volumes: readVolumes(id),
			evidence,
			generationContext: buildGenerationContext(id),
			model: configuration?.writingModel ?? outlineModelId,
			billingMode: mode,
			configured: Boolean(configuration),
			plan:
				current && committed
					? {
							version: current.version,
							origin: committed.origin ?? 'manual',
							chapters: committed.chapters.length,
							proposal: committed.proposal ? { slot: committed.proposal.slot, revision: committed.proposal.revision } : null,
						}
					: null,
			reference: reference ? { series: reference.series, specChars: reference.specText.length, drift: reference.drift } : null,
		},
		{ headers: { 'cache-control': 'no-store' } },
	)
}

export async function POST(request: NextRequest, context: Context) {
	if (!isSameOriginLoopback(request)) return NextResponse.json({ error: '请求来源无效。' }, { status: 403 })
	const { id } = await context.params
	if (!projectExists(id)) return NextResponse.json({ error: '作品不存在。' }, { status: 404 })

	let body: Record<string, unknown>
	try {
		body = await request.json()
	} catch {
		return NextResponse.json({ error: '请求内容无效。' }, { status: 400 })
	}

	const blocked = outlineBlockReason(id)
	if (blocked) return NextResponse.json({ error: blocked }, { status: 409 })

	// 章数既可以是作者填的整数，也可以是 'auto' 或缺省：后者让第一组调用把全书章数一并评估出来。
	const capacity = outlineCapacity(id)
	const chapterInput = body.plannedChapters
	const planned = chapterInput === undefined || chapterInput === null || chapterInput === 'auto' ? (capacity.volumeTarget || null) : Number(chapterInput)
	if (planned !== null && (!Number.isInteger(planned) || planned < 1 || planned > MAX_PLAN_CHAPTERS)) {
		return NextResponse.json({ error: `计划章节数需为 1 至 ${MAX_PLAN_CHAPTERS} 的整数，或填 auto 由模型按内容评估。` }, { status: 400 })
	}

	const configuration = getBailianConfiguration()
	const mode = billingMode(configuration?.baseURL ?? process.env.BAILIAN_BASE_URL)
	// 逐组调用：预览与确认都按「一次一组」的资料量折算，组数一并回显给界面。
	const { prompt: groupPrompt, groups, estimate } = outlineEstimate(id, planned, mode, configuration?.writingModel ?? outlineModelId)
	if (capacity.volumeTarget && planned !== capacity.volumeTarget && body.action !== 'finalize' && body.action !== 'save') {
		return NextResponse.json({error: `分卷计划共 ${capacity.volumeTarget} 章，请先调整分卷或按计划生成。`}, {status:400})
	}

	// 界面逐组推进：每次只生成一组章节，已生成部分留在浏览器里，最后一组返回可直接保存的整本规划。
	if (body.action === 'generate-group' || body.action === 'finalize') {
		if (body.action === 'generate-group' && body.allowExternalTransfer !== true) {
			return NextResponse.json({ error: '生成章纲需要把已核定的史料片段发送到百炼，请先明确确认资料外发。' }, { status: 400 })
		}
		const from = Number(body.from)
		if (body.action === 'generate-group' && (!Number.isInteger(from) || from < 1 || (planned !== null && from > planned))) {
			return NextResponse.json({ error: '本组起始章号无效，请从第 1 章重新开始。' }, { status: 400 })
		}
		const accumulated = Array.isArray(body.accumulated) ? (body.accumulated as Chapter[]) : []
		const book = body.book && typeof body.book === 'object' ? (body.book as OutlineBookFrame) : null
		try {
			if (body.action === 'finalize') {
				return NextResponse.json({ ...mergeOutlinePlan(id, { plannedChapters: planned, from: 1, accumulated, book }), groups, generated: accumulated.length })
			}
			const size = Number(body.groupSize ?? 10)
			if (!Number.isInteger(size) || size < 1 || size > 10) return NextResponse.json({error:'每次可生成 1 至 10 章。'}, {status:400})
			const result = await generateOutlineGroup(id, { plannedChapters: planned, from, accumulated, book, groupSize:size })
			// 自估时本组才定下全书章数，界面带着返回的 plannedChapters 继续后面的组。
			const total = result.plannedChapters
			const merged = [...accumulated, ...result.chapters]
			// 组内少给章节时界面会带着已有章数再请下一组，直到凑满计划章数或作者主动成稿。
			if (merged.length < total) return NextResponse.json({ ...result, generated: merged.length })
			return NextResponse.json({
				...mergeOutlinePlan(id, { plannedChapters: total, from: 1, accumulated: merged, book: result.book }),
				estimate: result.estimate,
				usage: result.usage,
				requestId: result.requestId,
				lastGroup: { from: result.from, to: result.to, chapters: result.chapters.length },
				groups: result.groups,
				generated: merged.length,
			})
		} catch (error) {
			if (error instanceof OutlineError) return NextResponse.json({ error: error.message }, { status: error.status })
			return NextResponse.json({ error: '章纲分组生成状态未知；未写入任何规划，请先核对百炼请求记录。' }, { status: 502 })
		}
	}

	// 默认只预览：先把将要外发的内容与用量上限摊开，授权之前不发送任何请求。
	if (body.action === 'stage') {
		const total = planned ?? capacity.suggestedChapters
		const end = Number(body.end)
		if (!Number.isInteger(end) || end < 1 || end > total) return NextResponse.json({error:'请核对本次规划的章数。'},{status:400})
		const current = readPlan(id)
		const prior = current ? parsePlan(current) : null
		if ((current?.version ?? 0) !== body.expectedVersion || (prior && (planProposalIssue(id,prior) || prior.chapters.length >= end))) {
			return NextResponse.json({error:'原章纲或提案已变化，无法直接追加，请刷新或复核。'},{status:409})
		}
		const skeleton = localOutlinePlan(id,total)!
		const chapters = [...(prior?.chapters ?? []), ...skeleton.chapters.slice(prior?.chapters.length ?? 0,end)]
		const ids = new Set<string>()
		for (const chapter of chapters) {
			if (ids.has(chapter.id)) chapter.id = 'chapter-' + crypto.randomUUID()
			ids.add(chapter.id)
		}
		return NextResponse.json({plan:{...(prior ?? skeleton),scope:skeleton.scope,chapters}})
	}
	if (body.action === 'skeleton') {
		// REQ-056：按选定提案重排本地骨架章纲，零 Token、不外发，且只作为待确认草稿。
		// 本地骨架优先使用分卷总数，未规划时从一组开始。
		const skeleton = localOutlinePlan(id, planned ?? capacity.suggestedChapters)
		if (!skeleton) return NextResponse.json({ error: '当前范围或故事脉络已失效，请复核后再试。' }, { status: 409 })
		const current = readPlan(id)
		const hash = sha256(JSON.stringify(skeleton))
		if (current && current.plan_hash === hash) {
			return NextResponse.json({ version: current.version, planHash: current.plan_hash, origin: 'local', chapters: skeleton.chapters.length, committed: false })
		}
		try {
			const result = commitPlan(id, skeleton, current?.version ?? 0)
			return NextResponse.json({ version: result.version, planHash: result.planHash, origin: 'local', chapters: skeleton.chapters.length, committed: true })
		} catch (error) {
			if (error instanceof PlanVersionError) return NextResponse.json({ error: error.message }, { status: 409 })
			return NextResponse.json({ error: error instanceof Error ? error.message : '无法保存本地骨架章纲。' }, { status: 400 })
		}
	}
	if (body.action !== 'generate') {
		return NextResponse.json({
			dryRun: true,
			prompt: { system: outlineSystemPrompt, user: groupPrompt },
			estimate,
			groups,
			capacity,
			plannedChapters: planned,
			// 界面据此标明这次预览用的是作者章数还是模型自估。
			chapterCountMode: planned === null ? 'auto' : 'manual',
		})
	}
	if (body.allowExternalTransfer !== true) {
		return NextResponse.json({ error: '生成大纲需要把已核定的史料片段发送到百炼，请先明确确认资料外发。' }, { status: 400 })
	}

	try {
		return NextResponse.json(await generateOutline(id, { plannedChapters: planned }))
	} catch (error) {
		if (error instanceof OutlineError) return NextResponse.json({ error: error.message }, { status: error.status })
		return NextResponse.json({ error: '大纲生成请求状态未知；未写入任何规划，请先核对百炼请求记录。' }, { status: 502 })
	}
}

export async function PUT(request: NextRequest, context: Context) {
	if (!isSameOriginLoopback(request)) return NextResponse.json({ error: '请求来源无效。' }, { status: 403 })
	const { id } = await context.params
	if (!projectExists(id)) return NextResponse.json({ error: '作品不存在。' }, { status: 404 })

	let body: { expectedVersion?: unknown; plan?: unknown; volumeRevision?:number; shift?:{index:number;delta:number} }
	try {
		body = await request.json()
	} catch {
		return NextResponse.json({ error: '请求内容无效。' }, { status: 400 })
	}
	if (!validPlan(body.plan)) return NextResponse.json({ error: '章节目录结构无效。' }, { status: 400 })

	const blocked = outlineBlockReason(id)
	if (blocked) return NextResponse.json({ error: blocked }, { status: 409 })

	const unknown = unknownEvidenceIds(body.plan, id)
	if (unknown.length) return NextResponse.json({ error: `大纲引用了不存在的证据编号：${unknown.join('、')}。` }, { status: 400 })

	// REQ-051：新版本会撤销上一次人工确认，因此缺少或不符预期版本一律拒绝，不回退成「按当前版本覆盖」。
	const expected = Number(body.expectedVersion)
	if (!Number.isInteger(body.expectedVersion) || expected < 0) {
		return NextResponse.json({ error: '保存章纲必须携带预期版本号，请重新载入后再保存。' }, { status: 400 })
	}

	const plan = stampProposal(id, { ...body.plan, schemaVersion: 2, origin: body.plan.origin ?? 'manual', generationContext: buildGenerationContext(id)! })
	const current = readPlan(id)
	// 证据编号是位置式的：同一编号在新版指向不同证据时显式提示，避免旧方案引用静默改指其他条目。
	// 新版本会使既有确认失效，此处警示作者逐条核对引用后再重新确认。
	const evidenceShift: string[] = []
	if (current) {
		const committed = parsePlan(current)
		const oldMap = new Map((committed.generationContext?.evidence ?? []).map((item) => [item.id, item.title]))
		for (const item of plan.generationContext?.evidence ?? []) {
			const oldTitle = oldMap.get(item.id)
			if (oldTitle !== undefined && oldTitle !== item.title) evidenceShift.push(`${item.id} 原「${oldTitle}」→ 现「${item.title}」`)
		}
	}
	try {
		const result = db.transaction(() => {
			const settings = readVolumes(id)
			if (body.volumeRevision !== undefined && body.volumeRevision !== settings.revision) throw new PlanVersionError()
			if (body.shift) {
				const {index,delta} = body.shift
				const volume = settings.volumes[index]
				if (!current || !Number.isInteger(index) || !volume || !Number.isInteger(delta) || volume.chapters + delta < 1 ||
					parsePlan(current).chapters.length + delta !== plan.chapters.length ||
					settings.volumes.reduce((n,v)=>n+v.chapters,0)+delta > MAX_PLAN_CHAPTERS) throw new Error('调整后的卷数或章节数量无效。')
				volume.chapters += delta
				db.prepare('UPDATE volume_plans SET content=?,revision=revision+1 WHERE project_id=?').run(JSON.stringify(settings),id)
				plan.generationContext = buildGenerationContext(id)!
			}
			return commitPlan(id,plan,expected)
		}).immediate()
		return NextResponse.json({ version: result.version, planHash: result.planHash, approval: null, chapters: [], evidenceShift })
	} catch (error) {
		if (error instanceof PlanVersionError) return NextResponse.json({ error: error.message }, { status: 409 })
		const message = error instanceof Error ? error.message : '无法保存章节目录。'
		return NextResponse.json({ error: message }, { status: 400 })
	}
}
