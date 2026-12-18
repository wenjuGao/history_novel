// 前后端共用的整章朗读文本处理；不要在此引入 Node 专用模块。
export const NARRATION_CHUNK_LIMIT = 450

export function narrationText(text) {
	return String(text ?? '')
		.replace(/【\s*虚构\s*】/gu, '')
		.replace(/^#+\s*/gm, '')
}

export function narrationSegments(text, limit = NARRATION_CHUNK_LIMIT) {
	const result = []
	let part = ''
	for (const char of narrationText(text)) {
		if (part.length + char.length > limit) {
			result.push(part)
			part = ''
		}
		part += char
		if (part.length >= limit * 0.55 && /[。！？；\n]/.test(char)) {
			result.push(part)
			part = ''
		}
	}
	return [...result, part].map((segment) => segment.trim()).filter(Boolean)
}

// 本地目录名只保留安全字符，并附加 32 位散列后缀避免不同编号映射到同一目录。
export function safeStorageName(value) {
	const text = String(value ?? '')
	const slug = text.replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'item'
	let hash = 2166136261
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index)
		hash = Math.imul(hash, 16777619)
	}
	return `${slug}-${(hash >>> 0).toString(16).padStart(8, '0')}`
}
