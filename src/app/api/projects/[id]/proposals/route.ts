import { NextResponse, type NextRequest } from 'next/server'
import { getBailianConfiguration } from '@/lib/bailian'
import { billingMode } from '@/lib/bailian-endpoint.mjs'
import { db } from '@/lib/db'
import { proposalInputHash } from '@/lib/proposal-binding'
import { adoptedEvidenceEvents, buildGenerationContext, outlineEvidence, proposalBrief, proposalWindow, saveProposalWindow } from '@/lib/plot-events'
import { projectStatus } from '@/lib/projects'
import {
	ProposalError,
	clearSelectedProposal,
	editProposal,
	generateModelProposals,
	listProposals,
	localProposalDrafts,
	proposalEstimateFor,
	proposalHistory,
	proposalPayload,
	proposalSystemPrompt,
	proposalsBlockedReason,
	replaceUnselectedProposals,
	selectProposal,
	type ProposalDraft,
} from '@/lib/plot-proposals'
import { activeReferenceSpec } from '@/lib/reference-spec'
import { isLoopbackRequest, isSameOriginLoopback } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

type Context = { params: Promise<{ id: string }> }

function projectExists(projectId: string) {
	return Boolean(db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId))
}

function readDraft(value: unknown): ProposalDraft | null {
	if (!value || typeof value !== 'object') return null
	const source = value as Record<string, unknown>
	const list = (item: unknown) => (Array.isArray(item) ? item.filter((entry) => typeof entry === 'string').map((entry) => (entry as string).trim().slice(0, 2000)).filter(Boolean) : null)
	const title = typeof source.title === 'string' ? source.title.trim() : ''
	const viewpoint = typeof source.viewpoint === 'string' ? source.viewpoint.trim() : ''
	const mainLine = typeof source.mainLine === 'string' ? source.mainLine.trim() : ''
	const conflicts = list(source.conflicts)
	const fiction = list(source.fiction)
	const evidence = list(source.evidence)
	if (!title || title.length > 120 || !viewpoint || viewpoint.length > 300 || !mainLine || mainLine.length > 4000) return null
	if (!conflicts?.length || !fiction?.length || !evidence) return null
	const synopsis = typeof source.synopsis === 'string' ? source.synopsis : ''
	if (synopsis.length > 6000 || conflicts.length > 20 || fiction.length > 20 || evidence.length > 40) return null
	return { title, viewpoint, mainLine, synopsis, conflicts, fiction, evidence }
}

/**
 * 本段设定（REQ-067）的请求字段：只在请求里出现这些键时才落库。
 * 年份键缺席即不动已保存的区间，显式传 null 才是清除；touchesWindow 用来判断是否动了区间。
 */
function windowFields(body: Record<string, unknown>) {
	if (body.startYear === undefined && body.endYear === undefined && body.brief === undefined) return null
	const year = (value: unknown) => {
		if (value === undefined) return undefined
		if (value === null || value === '') return null
		const parsed = Number(value)
		if (!Number.isInteger(parsed) || parsed === 0 || Math.abs(parsed) > 10000) throw new Error('本段年份需为非零整数年份。')
		return parsed
	}
	return {
		startYear: year(body.startYear),
		endYear: year(body.endYear),
		brief: typeof body.brief === 'string' ? body.brief : undefined,
		touchesWindow: body.startYear !== undefined || body.endYear !== undefined,
	}
}

export async function GET(request: NextRequest, context: Context) {
	if (!isLoopbackRequest(request)) return NextResponse.json({ error: '仅允许本机访问。' }, { status: 403 })
	const { id } = await context.params
	if (!projectExists(id)) return NextResponse.json({ error: '作品不存在。' }, { status: 404 })

	const configuration = getBailianConfiguration()
	const mode = billingMode(configuration?.baseURL ?? process.env.BAILIAN_BASE_URL)
	const generation = buildGenerationContext(id)
	const proposals = listProposals(id).map(p => ({
		...p, stale: p.inputHash !== proposalInputHash(id, p.inputHash.startsWith('v2-') ? p.evidence : undefined),
	}))
	const reference = activeReferenceSpec(id)
	const userPrompt = generation ? JSON.stringify(proposalPayload(id, generation)) : ''
	// 已采用事件的最早/最晚年份给界面的「取全段」按钮用；区间之外的条数也回显，免得作者以为事件丢了。
	const usable = adoptedEvidenceEvents(id)
	const bounds = usable.length
		? {
				startYear: Math.min(...usable.map((event) => event.start)),
				endYear: Math.max(...usable.map((event) => event.end)),
			}
		: null
	return NextResponse.json(
		{
			blocked: proposalsBlockedReason(id),
			suggestions: proposals.length >= 3 || !generation ? [] : localProposalDrafts(id).filter(d => !proposals.some(p => p.title === d.title)).slice(0,3-proposals.length),
			inputHash: proposalInputHash(id),
			evidence: outlineEvidence(id).map((item) => ({ id: item.id, title: item.event.title, start: item.event.start, end: item.event.end })),
			window: proposalWindow(id),
			brief: proposalBrief(id),
			bounds,
			totalEvents: usable.length,
			arcVersion: generation?.storyArc?.version ?? null,
			completed: projectStatus(id) === 'completed',
			proposals,
			selected: proposals.find((proposal) => proposal.status === 'selected') ?? null,
			history: proposals.map((proposal) => ({ slot: proposal.slot, revisions: proposalHistory(id, proposal.slot) })),
			model: configuration?.writingModel ?? null,
			billingMode: mode,
			configured: Boolean(configuration),
			estimate: userPrompt ? proposalEstimateFor(userPrompt, mode, configuration?.writingModel ?? 'qwen3.8-max') : null,
			specVersion: reference?.version ?? null,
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

	const action = typeof body.action === 'string' ? body.action : ''

	if (action === 'compose') {
		const draft = readDraft(body.proposal)
		const known = new Set(outlineEvidence(id).map(item => item.id))
		if (!draft || draft.evidence.some(key => !known.has(key))) return NextResponse.json({error:'请核对提案内容与引用。'}, {status:400})
		try {
			const selected = db.transaction(() => {
				if (body.inputHash !== proposalInputHash(id) || proposalsBlockedReason(id)) throw new Error('取材已变化，请刷新后重新选择。')
				const current = listProposals(id)
				if (body.revisions !== current.map(p => [p.slot,p.revision,p.status].join('-')).join(',')) throw new Error('提案已更新，请刷新后重新选择。')
				const slot = [1,2,3].find(n => !current.some(p => p.slot === n && p.status === 'selected'))!
				replaceUnselectedProposals(id,[draft],'manual',null)
				return selectProposal(id,slot)
			}).immediate()
			return NextResponse.json({selected})
		} catch (error) {
			return NextResponse.json({error:error instanceof Error ? error.message : '保存失败'}, {status:409})
		}
	}
	if (action === 'save' || action === 'select' || action === 'unselect') {
		const slot = Number(body.slot)
		if (!Number.isInteger(slot) || slot < 1 || slot > 3) return NextResponse.json({ error: '提案编号需为 1 至 3 的整数。' }, { status: 400 })
		try {
			if (action === 'save') {
				const draft = readDraft(body.proposal)
				if (!draft) return NextResponse.json({ error: '提案内容不完整：标题、视角、主线、冲突与虚构边界都必须填写。' }, { status: 400 })
				const known = new Set(outlineEvidence(id).map((item) => item.id))
				const unknown = draft.evidence.filter((item) => !known.has(item))
				if (unknown.length) return NextResponse.json({ error: `提案引用了不存在的证据编号：${unknown.join('、')}。` }, { status: 400 })
				return NextResponse.json({ proposal: editProposal(id, slot, draft), proposals: listProposals(id) })
			}
			if (action === 'select') return NextResponse.json({ selected: selectProposal(id, slot), proposals: listProposals(id) })
			clearSelectedProposal(id)
			return NextResponse.json({ proposals: listProposals(id) })
		} catch (error) {
			const message = error instanceof Error ? error.message : '提案操作失败。'
			return NextResponse.json({ error: message }, { status: 409 })
		}
	}

	const blocked = proposalsBlockedReason(id)
	if (blocked) return NextResponse.json({ error: blocked }, { status: 409 })

	// 本段设定先落库再生成：提案与哈希都按已保存的区间与录入拼装，一次请求内不会出现两套口径。
	try {
		const input = windowFields(body)
		if (input) {
			if (input.touchesWindow && projectStatus(id) === 'completed') {
				return NextResponse.json({ error: '作品已标记完结，本段起止已锁定；需要分段请先撤回为连载中。' }, { status: 409 })
			}
			saveProposalWindow(id, input)
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : '本段设定保存失败。'
		return NextResponse.json({ error: message }, { status: 400 })
	}
	if (action === 'window') {
		return NextResponse.json({
			window: proposalWindow(id),
			brief: proposalBrief(id),
			evidence: outlineEvidence(id).map((item) => ({ id: item.id, title: item.event.title, start: item.event.start, end: item.event.end })),
			inputHash: proposalInputHash(id),
			proposals: listProposals(id),
		})
	}

	const configuration = getBailianConfiguration()
	const mode = billingMode(configuration?.baseURL ?? process.env.BAILIAN_BASE_URL)
	const payload = proposalPayload(id, buildGenerationContext(id)!)
	const userPrompt = JSON.stringify(payload)
	const estimate = proposalEstimateFor(userPrompt, mode, configuration?.writingModel ?? 'qwen3.8-max')

	// 默认 dry run：先把将要外发的内容与用量上限摊开看，预览不发送任何请求。
	if (action !== 'local' && action !== 'generate') {
		return NextResponse.json({ dryRun: true, prompt: { system: proposalSystemPrompt, user: payload }, estimate })
	}

	if (action === 'local') {
		const drafts = localProposalDrafts(id)
		if (!drafts.length) return NextResponse.json({ error: '没有可用的已采用事件，无法拼装本地提案。' }, { status: 409 })
		return NextResponse.json({ proposals: replaceUnselectedProposals(id, drafts, 'local', null), source: 'local', usedModel: false })
	}

	if (body.allowExternalTransfer !== true) {
		return NextResponse.json({ error: '生成剧情提案需要把已核定的史料片段发送到百炼，请先明确确认资料外发。' }, { status: 400 })
	}
	try {
		return NextResponse.json(await generateModelProposals(id))
	} catch (error) {
		if (error instanceof ProposalError) return NextResponse.json({ error: error.message }, { status: error.status })
		return NextResponse.json({ error: '剧情提案请求状态未知；未写入任何提案，请先核对百炼请求记录。' }, { status: 502 })
	}
}
