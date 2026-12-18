import assert from 'node:assert/strict'
import {
	NARRATION_CHUNK_LIMIT,
	narrationSegments,
	narrationText,
	safeStorageName,
} from '../src/lib/narration-text.mjs'
import {
	audioFormat,
	looksLikeMp3,
	mergeAudioBuffers,
	mergeMp3Buffers,
	mergeWavBuffers,
	stripId3Tags,
} from '../src/lib/chapter-audio-merge.mjs'

const cleaned = narrationText('【虚构】\n# 第一章 起兵\n正文')
assert.equal(cleaned, '\n第一章 起兵\n正文')
assert.equal(narrationSegments('【虚构】\n# 第一章 起兵\n正文', NARRATION_CHUNK_LIMIT).join('|'), '第一章 起兵\n正文')
assert.deepEqual(narrationSegments('   \n【虚构】\n', NARRATION_CHUNK_LIMIT), [])

const punctuated = `${'甲'.repeat(250)}。${'乙'.repeat(250)}。`
const chunks = narrationSegments(punctuated, NARRATION_CHUNK_LIMIT)
assert.equal(chunks.length, 2, '接近上限时在标点处断句')
assert.equal(chunks[0], `${'甲'.repeat(250)}。`)
assert.ok(chunks.every((chunk) => chunk.length <= NARRATION_CHUNK_LIMIT))
const long = narrationSegments('丙'.repeat(1000), NARRATION_CHUNK_LIMIT)
assert.equal(long.length, 3)
assert.ok(long.every((chunk) => chunk.length <= NARRATION_CHUNK_LIMIT))
assert.equal(long.join(''), '丙'.repeat(1000))

const safeA = safeStorageName('../章节 a/b')
const safeB = safeStorageName('..%2F章节')
assert.match(safeA, /^[A-Za-z0-9_-]+$/)
assert.match(safeB, /^[A-Za-z0-9_-]+$/)
assert.notEqual(safeA, safeB)

function syncsafe(size) {
	return Buffer.from([(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f])
}

function id3v2(payload) {
	return Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([4, 0, 0]), syncsafe(payload.length), payload])
}

function mp3Frame(label) {
	return Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.from(label, 'utf8')])
}

function mp3File(label, { tail = true } = {}) {
	return Buffer.concat([
		id3v2(Buffer.from(`title=${label}`)),
		mp3Frame(label),
		...(tail ? [Buffer.concat([Buffer.from('TAG', 'latin1'), Buffer.alloc(125)])] : []),
	])
}

const first = mp3File('one')
const second = mp3File('two')
assert.equal(looksLikeMp3(first), true)
assert.equal(audioFormat(first), 'mp3')
assert.deepEqual(stripId3Tags(first), mp3Frame('one'), '去掉 ID3v2 头与 ID3v1 尾')
assert.deepEqual(mergeMp3Buffers([first, second]), Buffer.concat([mp3Frame('one'), mp3Frame('two')]))
assert.deepEqual(mergeAudioBuffers([first, second]).buffer, Buffer.concat([mp3Frame('one'), mp3Frame('two')]))
assert.throws(() => mergeMp3Buffers([Buffer.from('not audio')]))
assert.throws(() => mergeMp3Buffers([]))
const brokenTag = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([4, 0, 0]), syncsafe(9999), Buffer.from('x')])
assert.throws(() => stripId3Tags(brokenTag))

function wavFile(pcm, { sampleRate = 24000, channels = 1, bits = 16 } = {}) {
	const blockAlign = (channels * bits) / 8
	const fmt = Buffer.alloc(16)
	fmt.writeUInt16LE(1, 0)
	fmt.writeUInt16LE(channels, 2)
	fmt.writeUInt32LE(sampleRate, 4)
	fmt.writeUInt32LE(sampleRate * blockAlign, 8)
	fmt.writeUInt16LE(blockAlign, 12)
	fmt.writeUInt16LE(bits, 14)
	const pad = pcm.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)
	const riffSize = 4 + 8 + fmt.length + 8 + pcm.length + pad.length
	const out = Buffer.alloc(8 + riffSize)
	out.write('RIFF', 0, 'latin1')
	out.writeUInt32LE(riffSize, 4)
	out.write('WAVE', 8, 'latin1')
	out.write('fmt ', 12, 'latin1')
	out.writeUInt32LE(fmt.length, 16)
	fmt.copy(out, 20)
	out.write('data', 36, 'latin1')
	out.writeUInt32LE(pcm.length, 40)
	pcm.copy(out, 44)
	pad.copy(out, 44 + pcm.length)
	return out
}

const pcmOne = Buffer.from([1, 2, 3, 4])
const pcmTwo = Buffer.from([5, 6, 7, 8, 9, 10])
const wavOne = wavFile(pcmOne)
const wavTwo = wavFile(pcmTwo)
assert.equal(audioFormat(wavOne), 'wav')
const mergedWav = mergeWavBuffers([wavOne, wavTwo])
assert.equal(mergedWav.toString('latin1', 0, 4), 'RIFF')
assert.equal(mergedWav.readUInt32LE(4), mergedWav.length - 8)
assert.equal(mergedWav.toString('latin1', 8, 12), 'WAVE')
assert.equal(mergedWav.toString('latin1', 12, 16), 'fmt ')
assert.equal(mergedWav.toString('latin1', 36, 40), 'data')
assert.equal(mergedWav.readUInt32LE(40), pcmOne.length + pcmTwo.length)
assert.deepEqual(mergedWav.subarray(44, 44 + pcmOne.length + pcmTwo.length), Buffer.concat([pcmOne, pcmTwo]))
assert.equal(mergeAudioBuffers([wavOne, wavTwo]).format, 'wav')
assert.throws(() => mergeWavBuffers([wavOne, wavFile(pcmTwo, { sampleRate: 16000 })]), /格式不一致/)
assert.throws(() => mergeAudioBuffers([wavOne, first]), /格式不一致/)
assert.equal(audioFormat(Buffer.from('hello')), null)

console.log('PASS: narration segmentation, storage names, MP3/WAV local merging.')
