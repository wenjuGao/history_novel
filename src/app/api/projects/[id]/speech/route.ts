import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { logAiCall } from "@/lib/ai-call-log.mjs"
import { getBailianConfiguration } from "@/lib/bailian"
import { isSameOriginLoopback } from "@/lib/security"

function failure(error: string, status: number) {
	return NextResponse.json({ error }, { status })
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
	if (!isSameOriginLoopback(request)) return failure("仅限本机访问。", 403)
	const { id } = await params
	if (!db.prepare("SELECT 1 FROM projects WHERE id=?").get(id)) return failure("项目不存在。", 404)
	const body = await request.json().catch(() => null)
	if (body?.allowExternalTransfer !== true) return failure("请先确认将正文发送给千问。", 403)
	if (typeof body.text !== "string" || !body.text.trim() || Array.from(body.text).length > 500)
		return failure("每段需包含 1 至 500 个字符。", 400)
	try {
		const key = process.env.DASHSCOPE_TTS_API_KEY?.trim()
		const config = key ? null : getBailianConfiguration()
		const apiKey = key || (config?.billingMode === "pay-as-you-go" ? config.apiKey : null)
		if (!apiKey) return failure("请配置按量计费的百炼密钥或 DASHSCOPE_TTS_API_KEY，也可切换到系统语音。", 400)
		const endpoint = new URL("/api/v1/services/aigc/multimodal-generation/generation", config?.baseURL || "https://dashscope.aliyuncs.com")
		const params = { model: "qwen3-tts-flash", input: { text: body.text, voice: "Cherry", language_type: "Chinese" } }
		const { url, complete } = await logAiCall(db, { purpose: "正文语音合成", projectId: id, apiKey }, params, async (input) => {
			const response = await fetch(endpoint, {
				method: "POST",
				headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
				signal: AbortSignal.any([request.signal, AbortSignal.timeout(45000)]),
				redirect: "error",
				body: JSON.stringify(input),
			})
			if (!response.ok) throw Object.assign(new Error("千问朗读失败"), { status: response.status })
			const data = await response.json()
			const url = data.output?.audio?.url
			return { url, requestId: data.request_id, complete: typeof url === "string" && URL.canParse(url) && new URL(url).protocol === "https:" }
		})
		if (!complete) return failure("未收到可播放的音频。", 502)
		return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } })
	} catch (error) {
		if (error instanceof Error && "status" in error) return failure("千问朗读失败，请检查密钥、语音模型权限和额度。", 502)
		return failure("语音合成未完成，请稍后重试或使用系统语音。", 502)
	}
}
