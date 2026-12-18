import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { isLoopbackRequest } from '@/lib/security'
import { chapterAudioFile } from '@/lib/chapter-audio'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

function failure(error: string, status: number) {
	return NextResponse.json({ error }, { status })
}

function contentDisposition(filename: string, download: boolean) {
	const extension = filename.toLowerCase().endsWith('.wav') ? 'wav' : 'mp3'
	const fallback = `chapter-audio.${extension}`
	const encoded = encodeURIComponent(filename).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
	return `${download ? 'attachment' : 'inline'}; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

export async function GET(request: NextRequest, { params }: Context) {
	if (!isLoopbackRequest(request)) return failure('仅允许本机访问。', 403)
	const { id } = await params
	if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(id)) return failure('作品不存在。', 404)
	const chapterId = request.nextUrl.searchParams.get('chapterId')?.trim() ?? ''
	if (!chapterId || chapterId.length > 128) return failure('请提供有效的章节编号。', 400)
	const file = chapterAudioFile(id, chapterId)
	if (!file) return failure('整章音频尚未生成。', 404)

	const download = request.nextUrl.searchParams.get('download') === '1'
	const range = request.headers.get('range')
	let start = 0
	let end = file.size - 1
	let status = 200
	if (range) {
		const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
		if (!match || (match[1] === '' && match[2] === '')) {
			return new Response(null, {
				status: 416,
				headers: { 'Content-Range': `bytes */${file.size}`, 'Accept-Ranges': 'bytes' },
			})
		}
		if (match[1] === '') {
			const suffix = Number(match[2])
			if (!Number.isSafeInteger(suffix) || suffix <= 0) {
				return new Response(null, {
					status: 416,
					headers: { 'Content-Range': `bytes */${file.size}`, 'Accept-Ranges': 'bytes' },
				})
			}
			start = Math.max(0, file.size - suffix)
			end = file.size - 1
		} else {
			start = Number(match[1])
			end = match[2] === '' ? file.size - 1 : Math.min(Number(match[2]), file.size - 1)
			if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= file.size || start > end) {
				return new Response(null, {
					status: 416,
					headers: { 'Content-Range': `bytes */${file.size}`, 'Accept-Ranges': 'bytes' },
				})
			}
		}
		status = 206
	}
	const headers = new Headers({
		'Content-Type': file.mime,
		'Content-Length': String(end - start + 1),
		'Accept-Ranges': 'bytes',
		'Cache-Control': 'private, no-cache',
		'Content-Disposition': contentDisposition(file.filename, download),
		'X-Content-Type-Options': 'nosniff',
	})
	if (status === 206) headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`)
	const stream = createReadStream(file.path, { start, end })
	request.signal.addEventListener('abort', () => stream.destroy())
	return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status, headers })
}
