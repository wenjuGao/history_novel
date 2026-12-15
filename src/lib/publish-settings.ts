import 'server-only'

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
	DEFAULT_CONTENT_SECURITY_ENDPOINT,
	DEFAULT_SUSPECTED_THRESHOLD,
	resolveContentSecurityEndpoint,
} from './content-security.mjs'

export type PublishSettings = {
	accessKeyId: string
	accessKeySecret: string
	endpoint: string
	threshold: number
}

/** 本地文件只保存接入点与阈值；AccessKey 仅从环境变量读取，不落盘。 */
type StoredSettings = { endpoint?: string; threshold?: number }

function settingsPath() {
	return path.join(process.env.HISTORY_DATA_DIR || path.join(process.cwd(), 'data', 'local'), 'publish-settings.json')
}

function readStoredSettings(): StoredSettings {
	let raw: string
	try {
		raw = readFileSync(settingsPath(), 'utf8')
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
		throw error
	}
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch {
		throw new Error('本机发布自检配置格式无效。')
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('本机发布自检配置格式无效。')
	const settings = parsed as Record<string, unknown>
	if (settings.endpoint !== undefined && typeof settings.endpoint !== 'string') throw new Error('本机发布自检配置格式无效。')
	if (settings.threshold !== undefined && typeof settings.threshold !== 'number') throw new Error('本机发布自检配置格式无效。')
	return settings as StoredSettings
}

function normalizeThreshold(value: number) {
	if (!Number.isFinite(value) || value <= 0 || value > 100) throw new Error('疑似度阈值应在 0 到 100 之间。')
	return value
}

export function getPublishSettings(): PublishSettings {
	const stored = readStoredSettings()
	return {
		accessKeyId: process.env.CONTENT_SECURITY_ACCESS_KEY_ID?.trim() ?? '',
		accessKeySecret: process.env.CONTENT_SECURITY_ACCESS_KEY_SECRET?.trim() ?? '',
		endpoint: resolveContentSecurityEndpoint(
			stored.endpoint || process.env.CONTENT_SECURITY_ENDPOINT || DEFAULT_CONTENT_SECURITY_ENDPOINT,
		),
		threshold: normalizeThreshold(typeof stored.threshold === 'number' ? stored.threshold : DEFAULT_SUSPECTED_THRESHOLD),
	}
}

export function contentSecurityConfigured() {
	const settings = getPublishSettings()
	return Boolean(settings.accessKeyId && settings.accessKeySecret)
}

export function savePublishSettings(input: { endpoint?: string; threshold?: number }) {
	const previous = readStoredSettings()
	const endpoint = resolveContentSecurityEndpoint(input.endpoint ?? previous.endpoint ?? DEFAULT_CONTENT_SECURITY_ENDPOINT)
	const threshold = normalizeThreshold(input.threshold ?? previous.threshold ?? DEFAULT_SUSPECTED_THRESHOLD)
	// 只写回 endpoint/threshold，顺带清除历史版本遗留的密钥字段。
	const settings: StoredSettings = { endpoint, threshold }

	const target = settingsPath()
	mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
	const temporary = `${target}.${randomUUID()}.tmp`
	try {
		writeFileSync(temporary, JSON.stringify(settings), { mode: 0o600, flag: 'wx' })
		renameSync(temporary, target)
	} finally {
		try {
			unlinkSync(temporary)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
		}
	}
}

/** 给设置页回显：密钥只报告是否已配置，不回传明文。 */
export function publishConfigView() {
	const settings = getPublishSettings()
	return {
		configured: Boolean(settings.accessKeyId && settings.accessKeySecret),
		endpoint: settings.endpoint,
		threshold: settings.threshold,
	}
}
