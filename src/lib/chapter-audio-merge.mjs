// 同一模型、音色、参数下的分段音频合并。Token Plan 返回 MP3，按量 qwen3-tts-flash 返回 WAV。
function asBuffer(value) {
	if (Buffer.isBuffer(value)) return value
	if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
	throw new Error('音频数据格式无效。')
}

export function looksLikeMp3(buffer) {
	const data = asBuffer(buffer)
	if (data.length >= 10 && data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33) return true
	return data.length >= 2 && data[0] === 0xff && (data[1] & 0xe0) === 0xe0
}

export function audioFormat(buffer) {
	const data = asBuffer(buffer)
	if (
		data.length >= 12 &&
		data.toString('latin1', 0, 4) === 'RIFF' &&
		data.toString('latin1', 8, 12) === 'WAVE'
	) {
		return 'wav'
	}
	return looksLikeMp3(data) ? 'mp3' : null
}

export function stripId3Tags(buffer) {
	const data = asBuffer(buffer)
	let start = 0
	while (data.length - start >= 10 && data.toString('latin1', start, start + 3) === 'ID3') {
		const flags = data[start + 5]
		const size =
			((data[start + 6] & 0x7f) << 21) |
			((data[start + 7] & 0x7f) << 14) |
			((data[start + 8] & 0x7f) << 7) |
			(data[start + 9] & 0x7f)
		const total = 10 + size + (flags & 0x10 ? 10 : 0)
		if (total <= 0 || start + total > data.length) throw new Error('MP3 标签长度无效。')
		start += total
	}
	let end = data.length
	if (end - start >= 128 && data.toString('latin1', end - 128, end - 125) === 'TAG') end -= 128
	return data.subarray(start, end)
}

export function mergeMp3Buffers(buffers) {
	const parts = []
	for (const item of buffers) {
		const clean = stripId3Tags(asBuffer(item))
		if (clean.length < 2 || clean[0] !== 0xff || (clean[1] & 0xe0) !== 0xe0) {
			throw new Error('分段音频不是有效的 MP3。')
		}
		parts.push(clean)
	}
	if (!parts.length) throw new Error('没有可合并的音频。')
	return Buffer.concat(parts)
}

export function mergeWavBuffers(buffers) {
	const parsed = []
	for (const item of buffers) {
		const data = asBuffer(item)
		if (
			data.length < 12 ||
			data.toString('latin1', 0, 4) !== 'RIFF' ||
			data.toString('latin1', 8, 12) !== 'WAVE'
		) {
			throw new Error('分段音频不是有效的 WAV。')
		}
		let offset = 12
		let fmt = null
		const chunks = []
		while (offset + 8 <= data.length) {
			const id = data.toString('latin1', offset, offset + 4)
			const declared = data.readUInt32LE(offset + 4)
			const start = offset + 8
			const available = data.length - start
			const size = declared === 0xffffffff || declared > available ? available : declared
			if (id === 'fmt ') fmt = Buffer.from(data.subarray(start, start + size))
			else if (id === 'data') chunks.push(data.subarray(start, start + size))
			const next = start + size + (size % 2)
			if (next <= offset) break
			offset = next
		}
		if (!fmt || !chunks.length) throw new Error('WAV 缺少格式或音频数据。')
		parsed.push({ fmt, data: Buffer.concat(chunks) })
	}
	if (!parsed.length) throw new Error('没有可合并的音频。')
	const fmt = parsed[0].fmt
	for (const entry of parsed) {
		if (!entry.fmt.equals(fmt)) throw new Error('分段音频格式不一致，无法合并。')
	}
	const data = Buffer.concat(parsed.map((entry) => entry.data))
	const fmtPad = fmt.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)
	const dataPad = data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)
	const riffSize = 4 + 8 + fmt.length + fmtPad.length + 8 + data.length + dataPad.length
	const output = Buffer.alloc(8 + riffSize)
	output.write('RIFF', 0, 'latin1')
	output.writeUInt32LE(riffSize, 4)
	output.write('WAVE', 8, 'latin1')
	let offset = 12
	output.write('fmt ', offset, 'latin1')
	output.writeUInt32LE(fmt.length, offset + 4)
	fmt.copy(output, offset + 8)
	offset += 8 + fmt.length
	fmtPad.copy(output, offset)
	offset += fmtPad.length
	output.write('data', offset, 'latin1')
	output.writeUInt32LE(data.length, offset + 4)
	data.copy(output, offset + 8)
	offset += 8 + data.length
	dataPad.copy(output, offset)
	return output
}

export function mergeAudioBuffers(buffers) {
	if (!Array.isArray(buffers) || !buffers.length) throw new Error('没有可合并的音频。')
	const format = audioFormat(buffers[0])
	if (!format) throw new Error('不支持的分段音频格式。')
	for (const item of buffers) {
		if (audioFormat(item) !== format) throw new Error('分段音频格式不一致，无法合并。')
	}
	return { format, buffer: format === 'wav' ? mergeWavBuffers(buffers) : mergeMp3Buffers(buffers) }
}
