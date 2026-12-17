/** 阿里云内容安全增强版「AI 生成文本鉴别」（TextModerationPlus · text_aigc_detector）的最小 RPC 客户端，避免引入额外 SDK。 */
import { createHmac, randomUUID } from 'node:crypto';

export const CONTENT_SECURITY_ENDPOINTS = ['green-cip.cn-shanghai.aliyuncs.com', 'green-cip.cn-beijing.aliyuncs.com'];
export const DEFAULT_CONTENT_SECURITY_ENDPOINT = 'green-cip.cn-shanghai.aliyuncs.com';
export const DEFAULT_SUSPECTED_THRESHOLD = 60;

export function resolveContentSecurityEndpoint(value) {
	const endpoint = (value || DEFAULT_CONTENT_SECURITY_ENDPOINT).trim().toLowerCase();
	if (!CONTENT_SECURITY_ENDPOINTS.includes(endpoint)) {
		throw new Error('内容安全接入点仅支持上海或北京地域。');
	}
	return endpoint;
}

function percentEncode(value) {
	return encodeURIComponent(String(value))
		.replace(/!/g, '%21')
		.replace(/'/g, '%27')
		.replace(/\(/g, '%28')
		.replace(/\)/g, '%29')
		.replace(/\*/g, '%2A')
		.replace(/%7E/g, '~');
}

function sign(method, params, accessKeySecret) {
	const canonicalized = Object.keys(params)
		.sort()
		.map((key) => `${percentEncode(key)}=${percentEncode(params[key])}`)
		.join('&');
	const stringToSign = `${method}&${percentEncode('/')}&${percentEncode(canonicalized)}`;
	const signature = createHmac('sha1', `${accessKeySecret}&`).update(stringToSign).digest('base64');
	return `${canonicalized}&Signature=${percentEncode(signature)}`;
}

function normalizeRiskLevel(raw) {
	const level = String(raw ?? '').trim().toLowerCase();
	if (['high', 'medium', 'low', 'none'].includes(level)) return level;
	return 'unknown';
}

/**
 * 返回 { suspected, riskLevel, requestId, raw }。
 * suspected 为疑似 AI 生成度（0-100）：Label=aigc 时取 Confidence；Label=ugc 时取 100-Confidence；
 * nonLabel 或未检出标签按 0 处理。原始响应一并留存便于校准。
 */
export async function detectAigcText({ accessKeyId, accessKeySecret, endpoint, content, dataId }) {
	const host = resolveContentSecurityEndpoint(endpoint);
	const params = {
		Action: 'TextModerationPlus',
		Version: '2022-03-02',
		Format: 'JSON',
		AccessKeyId: accessKeyId,
		SignatureMethod: 'HMAC-SHA1',
		SignatureVersion: '1.0',
		SignatureNonce: randomUUID(),
		Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
		Service: 'text_aigc_detector',
		// text_aigc_detector 单次上限 5000 字，超出会被拒绝，这里兜底截断；分块由调用方负责。
		ServiceParameters: JSON.stringify({ content: String(content).slice(0, 5000), dataId }),
	};

	let response;
	try {
		// 正文可能有上万字，签名参数必须走 POST 表单体，避免 GET 查询串超出长度限制。
		response = await fetch(`https://${host}/`, {
			method: 'POST',
			headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
			body: sign('POST', params, accessKeySecret),
			signal: AbortSignal.timeout(30_000),
		});
	} catch {
		throw new Error('内容安全检测请求失败：无法连接阿里云内容安全服务。');
	}

	let payload;
	try {
		payload = await response.json();
	} catch {
		throw new Error(`内容安全检测返回无法解析（HTTP ${response.status}）。`);
	}

	const code = payload?.Code;
	if (!response.ok || (code !== undefined && String(code) !== '200')) {
		const message = typeof payload?.Message === 'string' && payload.Message ? payload.Message : `HTTP ${response.status}`;
		throw new Error(`内容安全检测失败：${message}`);
	}

	const data = payload?.Data ?? {};
	const results = Array.isArray(data.Result) ? data.Result : [];
	let aiScore = null;
	let humanScore = null;
	for (const item of results) {
		const label = String(item?.Label ?? '').trim().toLowerCase();
		const confidence = Number(item?.Confidence);
		if (!Number.isFinite(confidence)) continue;
		if (label === 'aigc') aiScore = Math.max(aiScore ?? 0, confidence);
		else if (label === 'ugc') humanScore = Math.max(humanScore ?? 0, confidence);
	}
	let suspected = 0;
	if (aiScore !== null) suspected = aiScore;
	else if (humanScore !== null) suspected = 100 - humanScore;

	return {
		suspected: Math.min(100, Math.max(0, suspected)),
		riskLevel: normalizeRiskLevel(data.RiskLevel),
		requestId: typeof payload?.RequestId === 'string' ? payload.RequestId : null,
		raw: payload,
	};
}
