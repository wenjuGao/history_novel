import { resolveBailianEndpoint } from './bailian-endpoint.mjs'

export const SPEECH_PROVIDERS = {
	'token-plan': {
		model: 'qwen-audio-3.0-tts-plus',
		voice: 'longanhuan_v3.6',
		path: '/api/v1/services/audio/tts/SpeechSynthesizer',
	},
	'pay-as-you-go': {
		model: 'qwen3-tts-flash',
		voice: 'Cherry',
		path: '/api/v1/services/aigc/multimodal-generation/generation',
	},
}

export function speechProvider(billingMode, baseURL) {
	const provider = SPEECH_PROVIDERS[billingMode]
	if (!provider) throw new Error('未知的语音计费模式。')
	return {
		model: provider.model,
		voice: provider.voice,
		url: new URL(provider.path, resolveBailianEndpoint(baseURL)).toString(),
	}
}

export function speechParameters(billingMode, text) {
	const provider = SPEECH_PROVIDERS[billingMode]
	if (!provider) throw new Error('未知的语音计费模式。')
	const input =
		billingMode === 'token-plan'
			? { text, voice: provider.voice, format: 'mp3', sample_rate: 22050 }
			: { text, voice: provider.voice, language_type: 'Chinese' }
	return { model: provider.model, input }
}

// Token Plan 返回的 OSS 签名地址是 http，升级到 https 后仍可访问，也避免页面混合内容问题。
export function playableAudioUrl(value) {
	if (typeof value !== 'string') return null
	const raw = value.trim()
	if (!URL.canParse(raw)) return null
	const url = raw.replace(/^http:\/\//i, 'https://')
	return new URL(url).protocol === 'https:' ? url : null
}
