// 页面与命令行共用。只序列化请求体，排除 SDK 配置、请求头、响应正文及原始异常。
function redact(value, apiKey) {
	if (typeof value !== 'string') return value
	const text = apiKey ? value.replaceAll(apiKey, '[已隐藏]') : value
	return text.replace(/\bBearer\s+[\w.+/=-]+|\bsk-[\w-]{12,}/gi, '[已隐藏]')
}

/**
 * 在外发之前登记每一次实际调用。流式请求的 send 必须等到流消费完成再返回。
 * @template {{model: string}} P
 * @template T
 * @param {import('better-sqlite3').Database} database
 * @param {{purpose: string, projectId?: string, detail?: string, apiKey: string}} context
 * @param {P} parameters
 * @param {(body: P) => T} send
 * @returns {Promise<Awaited<T>>}
 */
export async function logAiCall(database, { purpose, projectId, detail, apiKey }, parameters, send) {
	const clean = (value) => redact(value, apiKey)
	const json = JSON.stringify(parameters, (key, value) =>
		/^(?:api[_-]?key|authorization|headers|access[_-]?token|password|secret)$/i.test(key) ? '[已隐藏]' : clean(value),
	)
	const start = Date.now()
	const { lastInsertRowid } = database.prepare(`
		INSERT INTO ai_call_logs(project_id, purpose, detail, model, parameters_json, started_at, status)
		VALUES (?, ?, ?, ?, ?, ?, 'running')
	`).run(projectId ?? null, purpose, clean(detail) ?? null, clean(parameters.model), json, start)

	function finish(status, summary, requestId, usage) {
		try {
			database.prepare(`
				UPDATE ai_call_logs SET duration_ms=?, status=?, error_summary=?, request_id=?,
					prompt_tokens=?, completion_tokens=? WHERE id=?
			`).run(Math.max(0, Date.now() - start), status, summary, clean(requestId) ?? null,
				usage?.prompt_tokens ?? null, usage?.completion_tokens ?? null, lastInsertRowid)
		} catch {
			// 已收到的付费结果必须继续交给业务保存，避免仅因日志更新失败而重发。
			console.error('无法更新 AI 调用日志', lastInsertRowid)
		}
	}

	try {
		const result = await send(parameters)
		const reason = result?.finishReason ?? result?.choices?.[0]?.finish_reason
		const incomplete = result?.complete === false || (reason && reason !== 'stop')
		finish(incomplete ? 'incomplete' : 'success', incomplete ? (reason === 'length' ? '达到输出长度上限' : '输出未完成') : null,
			result?.requestId ?? result?.id ?? result?._request_id, result?.usage)
		return result
	} catch (error) {
		const summary = Number.isInteger(error?.status) ? `HTTP ${error.status}`
			: /abort|timeout/i.test(error?.name) ? '请求中止或超时' : '调用失败或连接中断'
		finish('failed', summary, error?.requestID)
		throw error
	}
}
