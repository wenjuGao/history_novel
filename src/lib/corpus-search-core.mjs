// 服务端检索与离线索引脚本共用：模型配置、向量归一化、中文 trigram 查询与 RRF 融合。
// 这里不依赖 better-sqlite3，也不 import server-only，CLI 与测试可以直接引入。
import { Converter } from 'opencc-js'

const toTraditional = Converter({ from: 'cn', to: 'tw' })

export const EMBEDDING_PROVIDER = 'dashscope'
export const EMBEDDING_MODEL = 'text-embedding-v4'
export const EMBEDDING_DIM = 1024
/** 北京按量价：¥0.5 / 百万输入 token，用于离线脚本的预算上限粗算。 */
export const EMBEDDING_COST_PER_MILLION_CNY = 0.5
export const CHUNK_RULE = 'entry-v1:yearLabel+text+modern<=2000'

/** 入库与查询向量都做 L2 归一化，vec0 默认的欧氏距离即等价于余弦距离。 */
export function normalizeVector(values, dim = EMBEDDING_DIM) {
	const source = values instanceof Float32Array ? values : Array.from(values ?? [])
	if (source.length !== dim) throw new Error(`向量维度应为 ${dim}，实际为 ${source.length}。`)
	let sum = 0
	for (const value of source) sum += value * value
	const scale = Math.sqrt(sum) || 1
	const result = new Float32Array(dim)
	for (let index = 0; index < dim; index += 1) result[index] = source[index] / scale
	return result
}

/**
 * FTS5 trigram 按三字符切词：中文查询要拆成滑动三字组，整句当一个短语会因字序差异漏召。
 * 词组过多时均匀取样，避免长查询把整张表拖慢；短于三字的查询返回 null，交给向量单路。
 */
export function trigramQuery(query) {
	const text = String(query ?? '').trim()
	const segments = text.match(/[\u3400-\u9fff]+|[A-Za-z0-9]+/g) ?? []
	const terms = []
	for (const segment of segments) {
		if (/^[\u3400-\u9fff]+$/.test(segment)) {
			if (segment.length < 3) continue
			// 原文按繁体入库、白话译文是简体，查询同时生成两种字形才不会漏掉其中一列。
			for (const variant of new Set([segment, toTraditional(segment)])) {
				for (let index = 0; index + 3 <= variant.length; index += 1) terms.push(variant.slice(index, index + 3))
			}
		} else if (segment.length >= 3) {
			terms.push(segment)
		}
	}
	const unique = [...new Set(terms)]
	const step = Math.max(1, Math.ceil(unique.length / 16))
	const sampled = unique.filter((_, index) => index % step === 0).slice(0, 16)
	if (!sampled.length) return null
	return sampled.map((term) => `"${term}"`).join(' OR ')
}

/**
 * Reciprocal Rank Fusion：两个召回路只按名次相加，不直接混用BM25分值与向量距离。
 * k=60 是常用默认值，能压低单路第一名独大的影响。
 */
export function rrfFuse(vectorKeys, ftsKeys, k = 60) {
	const fused = new Map()
	vectorKeys.forEach((key, index) => {
		const item = fused.get(key) ?? { entryKey: key, score: 0, vectorRank: null, ftsRank: null }
		item.score += 1 / (k + index + 1)
		item.vectorRank = index + 1
		fused.set(key, item)
	})
	ftsKeys.forEach((key, index) => {
		const item = fused.get(key) ?? { entryKey: key, score: 0, vectorRank: null, ftsRank: null }
		item.score += 1 / (k + index + 1)
		item.ftsRank = index + 1
		fused.set(key, item)
	})
	return [...fused.values()].sort((a, b) => b.score - a.score)
}
