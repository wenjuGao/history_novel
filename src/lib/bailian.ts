import 'server-only'

import OpenAI from 'openai'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { resolveBailianEndpoint, billingMode } from './bailian-endpoint.mjs'
import { speechProvider } from './speech-endpoint.mjs'

export const BAILIAN_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'

export const BAILIAN_MODELS = {
	'qwen3.8-max': {
		name: 'Qwen 3.8 Max',
		role: '写作规格、大纲与章节正文',
		inputPricePerMillion: 12,
		outputPricePerMillion: 36
	},
	'qwen3.8-flash': {
		name: 'Qwen 3.8 Flash',
		role: '史料提取、关联辅助与规则审阅',
		inputPricePerMillion: 0.8,
		outputPricePerMillion: 2.7
	}
} as const

export type BailianModelId = keyof typeof BAILIAN_MODELS

export type BailianConfiguration = {
	apiKey: string
	baseURL: string
	billingMode: string
	writingModel: BailianModelId
	fastModel: BailianModelId
}

type LocalSettings = { apiKey?: string; writingModel?: BailianModelId; fastModel?: BailianModelId }

function settingsPath() {
	return path.join(process.env.HISTORY_DATA_DIR || path.join(process.cwd(), 'data', 'local'), 'model-settings.json')
}

function readLocalSettings(): LocalSettings {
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
		throw new Error('本机模型配置格式无效。')
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('本机模型配置格式无效。')
	const settings = parsed as Record<string, unknown>
	if ((settings.apiKey !== undefined && typeof settings.apiKey !== 'string') ||
		(settings.writingModel !== undefined && typeof settings.writingModel !== 'string') ||
		(settings.fastModel !== undefined && typeof settings.fastModel !== 'string')) {
		throw new Error('本机模型配置格式无效。')
	}
	return {
		apiKey: settings.apiKey as string | undefined,
		writingModel: settings.writingModel === undefined ? undefined : parseModelId(settings.writingModel as string, 'qwen3.8-max'),
		fastModel: settings.fastModel === undefined ? undefined : parseModelId(settings.fastModel as string, 'qwen3.8-flash')
	}
}

function parseModelId(value: string | undefined, fallback: BailianModelId): BailianModelId {
	if (!value) return fallback
	if (Object.hasOwn(BAILIAN_MODELS, value)) return value as BailianModelId
	throw new Error('百炼模型配置不在项目允许列表中。')
}

export function saveBailianSettings(input: { apiKey: string; writingModel: string; fastModel: string }) {
	const writingModel = parseModelId(input.writingModel, 'qwen3.8-max')
	const fastModel = parseModelId(input.fastModel, 'qwen3.8-flash')
	if (!input.writingModel || !input.fastModel || input.apiKey.length > 4096 || /[\r\n\0]/.test(input.apiKey)) {
		throw new Error('模型或密钥格式无效。')
	}
	const previous = readLocalSettings()
	const settings = { apiKey: input.apiKey.trim() || previous.apiKey, writingModel, fastModel }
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

export function getBailianModels() {
	const local = readLocalSettings()
	return {
		writingModel: parseModelId(local.writingModel || process.env.BAILIAN_MODEL_WRITING, 'qwen3.8-max'),
		fastModel: parseModelId(local.fastModel || process.env.BAILIAN_MODEL_FAST, 'qwen3.8-flash')
	}
}

export function getBailianConfiguration(): BailianConfiguration | null {
	const local = readLocalSettings()
	const apiKey = local.apiKey?.trim() || process.env.DASHSCOPE_API_KEY?.trim()
	if (!apiKey) return null

	const baseURL = resolveBailianEndpoint(process.env.BAILIAN_BASE_URL)

	return {
		apiKey,
		baseURL,
		billingMode: billingMode(baseURL),
		...getBailianModels()
	}
}

export type SpeechConfiguration = {
	apiKey: string
	billingMode: string
	model: string
	voice: string
	url: string
}

export function getSpeechConfiguration(): SpeechConfiguration | null {
	const dedicatedKey = process.env.DASHSCOPE_TTS_API_KEY?.trim()
	if (dedicatedKey) {
		return { apiKey: dedicatedKey, billingMode: 'pay-as-you-go', ...speechProvider('pay-as-you-go') }
	}
	const configuration = getBailianConfiguration()
	if (!configuration) return null
	const mode = configuration.billingMode === 'token-plan' ? 'token-plan' : 'pay-as-you-go'
	return { apiKey: configuration.apiKey, billingMode: mode, ...speechProvider(mode, configuration.baseURL) }
}

export function createBailianClient(configuration = getBailianConfiguration()) {
	if (!configuration) throw new Error('请在设置中配置 API Key 或在服务端环境变量配置 DASHSCOPE_API_KEY。')
	return new OpenAI({ apiKey: configuration.apiKey, baseURL: configuration.baseURL })
}
