import assert from 'node:assert/strict'
import { speechProvider, speechParameters, playableAudioUrl } from '../src/lib/speech-endpoint.mjs'

const tokenPlan = speechProvider('token-plan', 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1')
assert.equal(tokenPlan.url, 'https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer')
assert.equal(tokenPlan.model, 'qwen-audio-3.0-tts-plus')
assert.equal(tokenPlan.voice, 'longanhuan_v3.6')
assert.deepEqual(speechParameters('token-plan', '听一段正文'), {
	model: 'qwen-audio-3.0-tts-plus',
	input: { text: '听一段正文', voice: 'longanhuan_v3.6', format: 'mp3', sample_rate: 22050 },
})

const payg = speechProvider('pay-as-you-go')
assert.equal(payg.url, 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation')
assert.equal(payg.model, 'qwen3-tts-flash')
assert.equal(payg.voice, 'Cherry')
assert.deepEqual(speechParameters('pay-as-you-go', '听一段正文'), {
	model: 'qwen3-tts-flash',
	input: { text: '听一段正文', voice: 'Cherry', language_type: 'Chinese' },
})

assert.throws(() => speechProvider('unknown'))
assert.throws(() => speechProvider('token-plan', 'https://evil.example/compatible-mode/v1'))

const signed = 'dashscope-result-bj.oss-cn-beijing.aliyuncs.com/prod/audio.mp3?Expires=1&Signature=a%2Bb%3D'
assert.equal(playableAudioUrl('http://' + signed), 'https://' + signed)
assert.equal(playableAudioUrl('https://' + signed), 'https://' + signed)
for (const value of [undefined, '', 'not a url', 'ftp://example.test/audio.mp3', 'file:///tmp/audio.mp3']) {
	assert.equal(playableAudioUrl(value), null)
}
console.log('PASS: Token Plan and pay-as-you-go speech providers.')
