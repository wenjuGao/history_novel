import { resolveBailianEndpoint } from './bailian-endpoint.mjs'

// Embedding 独立于写作模型的 Token Plan 配置：Token Plan 端点只开放聊天模型，不提供 embeddings。
// 要用向量检索需单独配置按量付费的 DASHSCOPE_EMBEDDING_API_KEY；未配置时检索自动退回 FTS5 单路。

export const DEFAULT_EMBEDDING_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'

export function embeddingConfiguration() {
	const apiKey = process.env.DASHSCOPE_EMBEDDING_API_KEY?.trim()
	if (!apiKey) return null
	return {
		apiKey,
		baseURL: resolveBailianEndpoint(process.env.EMBEDDING_BASE_URL || DEFAULT_EMBEDDING_BASE_URL),
	}
}
