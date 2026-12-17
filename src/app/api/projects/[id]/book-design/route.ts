import { NextResponse, type NextRequest } from 'next/server'
import { getBailianConfiguration } from '@/lib/bailian'
import { bookCoverImage, bookDesign, chooseBookCover, chooseBookTitle, generateBookCover, generateBookTitles } from '@/lib/book-design'
import { isLoopbackRequest, isSameOriginLoopback } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Context = { params: Promise<{ id: string }> }

function fail(error: string, status: number) {
	return NextResponse.json({ error }, { status })
}

function roundNumber(id: unknown): id is number {
	return typeof id === 'number' && Number.isSafeInteger(id) && id > 0
}

export async function GET(request: NextRequest, { params }: Context) {
	if (!isLoopbackRequest(request)) return fail('仅允许本机访问。', 403)
	const { id } = await params
	const cover = request.nextUrl.searchParams.get('cover')
	if (cover !== null) {
		const round = Number(cover)
		const result = roundNumber(round) && bookCoverImage(id, round)
		if (!result) return fail('封面不存在。', 404)
		return new Response(Uint8Array.from(result.image), {
			headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
		})
	}
	const design = bookDesign(id)
	return design ? NextResponse.json(design, { headers: { 'Cache-Control': 'no-store' } }) : fail('作品不存在。', 404)
}

export async function POST(request: NextRequest, { params }: Context) {
	if (!isSameOriginLoopback(request)) return fail('请求来源无效。', 403)
	const { id } = await params
	const body = await request.json().catch(() => null)
	const action = body?.action
	if (action !== 'generateTitles' && action !== 'generateCover' && action !== 'chooseTitle' && action !== 'chooseCover') {
		return fail('请选择有效的书名或封面操作。', 400)
	}
	const design = bookDesign(id)
	if (!design) return fail('作品不存在。', 404)

	if (action === 'chooseTitle' || action === 'chooseCover') {
		if (!roundNumber(body.roundId)) return fail('请选择有效的生成轮次。', 400)
		const chosen = action === 'chooseTitle'
			? typeof body.title === 'string' && chooseBookTitle(id, body.roundId, body.title)
			: chooseBookCover(id, body.roundId)
		return chosen ? NextResponse.json(bookDesign(id)) : fail('找不到所选的书名或封面。', 404)
	}

	if (body.prompt != null && typeof body.prompt !== 'string') return fail('自定义提示须为文本。', 400)
	const prompt: string = body.prompt?.trim() ?? ''
	if (prompt.length > 1000) return fail('自定义提示最多 1000 个字符。', 400)
	const forTitle = action === 'generateTitles'
	if (forTitle && !design.canGenerateTitles) return fail('请先选定故事构思并保存章节规划。', 409)
	if (!forTitle && body.title !== design.title) return fail('当前书名已更新，请确认后重新生成封面。', 409)
	if (body.allowExternalTransfer !== true) return fail('请先确认将生成所需内容发送给百炼。', 400)

	let config
	try {
		config = getBailianConfiguration()
	} catch {
		return fail('百炼配置无效，请检查模型或服务地址。', 400)
	}
	if (!config) return fail('请先在「设置」配置百炼 API Key。', 400)
	try {
		if (forTitle) {
			if (!await generateBookTitles(id, design, prompt, config)) return fail('请先选定故事构思并保存章节规划。', 409)
		} else {
			await generateBookCover(id, design.title, prompt, config)
		}
		return NextResponse.json(bookDesign(id))
	} catch {
		return fail(forTitle ? '本轮书名生成失败，请检查百炼模型配置或重试。' : '本轮封面生成失败，请检查百炼图像模型权限或重试。', 502)
	}
}
