import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { logAiCall } from "@/lib/ai-call-log.mjs"
import { getSpeechConfiguration } from "@/lib/bailian"
import { speechParameters, playableAudioUrl } from "@/lib/speech-endpoint.mjs"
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
		const speech = getSpeechConfiguration()
		if (!speech) return failure("请配置百炼密钥或 DASHSCOPE_TTS_API_KEY，也可切换到系统语音。", 400)
		const params = speechParameters(speech.billingMode, body.text)
		const { url, complete } = await logAiCall(db, { purpose: "正文语音合成", projectId: id, apiKey: speech.apiKey }, params, async (input) => {
			const response = await fetch(speech.url, {
				method: "POST",
				headers: { Authorization: "Bearer " + speech.apiKey, "Content-Type": "application/json" },
				signal: AbortSignal.any([request.signal, AbortSignal.timeout(45000)]),
				redirect: "error",
				body: JSON.stringify(input),
			})
			if (!response.ok) throw Object.assign(new Error("千问朗读失败"), { status: response.status })
			const data = await response.json()
			const url = playableAudioUrl(data.output?.audio?.url)
			return { url, requestId: data.request_id, complete: Boolean(url) }
		})
		if (!complete || !url) return failure("未收到可播放的音频。", 502)
		return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } })
	} catch (error) {
		if (error instanceof Error && "status" in error) return failure("千问朗读失败，请检查密钥、语音模型权限和额度。", 502)
		return failure("语音合成未完成，请稍后重试或使用系统语音。", 502)
	}
}
