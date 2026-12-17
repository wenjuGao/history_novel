import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { seedStoryPlan } from './lib/story-chain.mjs'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII='

if (process.env.BOOK_DESIGN_FIXTURE === '1') {
	const onlineFetch = globalThis.fetch
	let coverAttempts = 0
	globalThis.fetch = async (input, options) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
		if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return onlineFetch(input, options)
		assert.equal(url.hostname, 'token-plan.cn-beijing.maas.aliyuncs.com')
		assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer fixture-only')
		const request = JSON.parse(options.body)
		if (url.pathname === '/compatible-mode/v1/chat/completions') {
			const prompt = JSON.parse(request.messages[1].content)
			assert.ok(prompt.story.mainLine)
			assert.ok(prompt.chapters.length)
			assert.equal(prompt.chapters[0].excerpt, '这段已接受的正文可用于拟名。')
			if (prompt.prompt === '模拟拟名失败') return new Response(null, { status: 503 })
			const second = prompt.prompt === '更有悬疑感'
			if (second) assert.equal(prompt.recentRounds[0].prompt, '偏史诗感')
			const titles = second ? ['残钟夜渡', '宫门未启'] : ['汴水长夜', '改元之后']
			return Response.json({
				id: 'fixture-title',
				choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ titles }) } }],
			})
		}
		assert.equal(url.pathname, '/api/v1/services/aigc/multimodal-generation/generation')
		assert.equal(request.model, 'qwen-image-3.0-pro')
		assert.equal(request.parameters.size, '1024*1536')
		assert.equal(request.parameters.response_format, 'b64_json')
		const description = request.input.messages[0].content[0].text
		if (description.includes('旧版作品')) assert.match(description, /从书名的意象出发/)
		else assert.match(description, description.includes('深青') ? /汴水长夜/ : /残钟夜渡/)
		if (++coverAttempts === 2) return new Response(null, { status: 503 })
		return Response.json({ request_id: 'fixture-cover', output: { choices: [{ message: { content: [{ image: `data:image/png;base64,${png}` }] } }] } })
	}
} else {
	const tempRoot = realpathSync(os.tmpdir())
	const directory = mkdtempSync(path.join(tempRoot, 'book-design-'))
	const databaseFile = path.join(directory, 'workspace.sqlite')
	const legacy = new Database(databaseFile)
	legacy.exec(readFileSync('src/lib/migrations/001-initial.sql', 'utf8'))
	legacy.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
		.run('legacy-book', '旧版作品', new Date().toISOString(), new Date().toISOString())
	legacy.close()
	const socket = createServer()
	socket.listen(0, '127.0.0.1')
	await once(socket, 'listening')
	const port = socket.address().port
	await new Promise(resolve => socket.close(resolve))
	const base = `http://127.0.0.1:${port}`
	const server = spawn(process.execPath, ['--import', import.meta.url, 'node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
		detached: process.platform !== 'win32',
		windowsHide: true,
		stdio: ['ignore', 'pipe', 'pipe'],
		env: {
			...process.env, HISTORY_TEST_BUILD: '1', HISTORY_DATA_DIR: directory, BOOK_DESIGN_FIXTURE: '1',
			DASHSCOPE_API_KEY: 'fixture-only', BAILIAN_MODEL_WRITING: 'qwen3.8-max', BAILIAN_MODEL_FAST: 'qwen3.8-flash',
			BAILIAN_BASE_URL: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', NEXT_TELEMETRY_DISABLED: '1',
		},
	})
	let logs = ''
	let database
	try {
		await new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('隔离测试服务启动超时。')), 90000)
			function capture(chunk) {
				logs = (logs + chunk.toString()).slice(-8000)
				if (logs.includes('Ready in')) {
					clearTimeout(timer)
					resolve()
				}
			}
			server.stdout.on('data', capture)
			server.stderr.on('data', capture)
			server.once('exit', code => {
				clearTimeout(timer)
				reject(new Error(`隔离服务已退出 (${code})。`))
			})
		})
		const { projectId, send, state } = await seedStoryPlan(base, { name: '拟名封面回归' })
		const route = `/api/projects/${projectId}/book-design`
		const newProject = (await send('/api/projects', { name: '其他作品' }, 201)).project
		const otherRoute = `/api/projects/${newProject.id}/book-design`
		const generate = (action, prompt, title) => ({ action, prompt, title, allowExternalTransfer: true })
		const migrated = await send('/api/projects/legacy-book/book-design')
		assert.equal(migrated.title, '旧版作品')
		assert.equal(migrated.coverId, null)
		await send(otherRoute, generate('generateTitles', '偏史诗感'), 409)
		await send(route, { action: 'generateTitles', prompt: '未允许外发' }, 400)

		database = new Database(databaseFile)
		const plan = database.prepare('SELECT * FROM story_plans WHERE project_id = ?').get(projectId)
		const chapter = state.plan.chapters[0]
		const now = new Date().toISOString()
		database.prepare(`INSERT INTO chapter_drafts(project_id, plan_version, plan_hash, chapter_id, chapter_title, content, status, input_hash, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, 'accepted', 'fixture', ?, ?)`).run(projectId, plan.version, plan.plan_hash, chapter.id, chapter.title, '这段已接受的正文可用于拟名。', now, now)
		const draft = database.prepare('SELECT * FROM chapter_drafts WHERE project_id = ?').get(projectId)
		const initial = await send(route)
		assert.equal(initial.canGenerateTitles, true)

		const first = await send(route, generate('generateTitles', '偏史诗感'))
		await send(route, generate('generateTitles', '模拟拟名失败'), 502)
		assert.deepEqual((await send(route)).titleRounds, first.titleRounds)
		const next = await send(route, generate('generateTitles', '更有悬疑感'))
		assert.equal(next.title, initial.title)
		assert.equal(next.titleRounds.length, 2)
		const firstTitle = { action: 'chooseTitle', roundId: first.titleRounds[0].id, title: '汴水长夜' }
		await send(otherRoute, firstTitle, 404)
		assert.equal((await send(route, firstTitle)).title, '汴水长夜')
		assert.deepEqual(database.prepare('SELECT * FROM story_plans WHERE project_id = ?').get(projectId), plan)
		assert.deepEqual(database.prepare('SELECT * FROM chapter_drafts WHERE project_id = ?').get(projectId), draft)

		const cover = await send(route, generate('generateCover', '深青水墨', '汴水长夜'))
		const firstCover = cover.coverRounds[0].id
		assert.equal(cover.coverId, null)
		await send(otherRoute, { action: 'chooseCover', roundId: firstCover }, 404)
		await send(route, { action: 'chooseCover', roundId: firstCover })
		const asset = await fetch(`${base}${route}?cover=${firstCover}`)
		assert.equal(asset.headers.get('content-type'), 'image/png')
		assert.equal(Buffer.from(await asset.arrayBuffer()).toString('base64'), png)
		await send(`${otherRoute}?cover=${firstCover}`, undefined, 404)

		await send(route, { action: 'chooseTitle', roundId: next.titleRounds[0].id, title: '残钟夜渡' })
		await send(route, generate('generateCover', '深青水墨', '汴水长夜'), 409)
		const secondCoverInput = generate('generateCover', '降低饱和度', '残钟夜渡')
		await send(route, secondCoverInput, 502)
		const retained = await send(route)
		assert.equal(retained.coverId, firstCover)
		assert.equal(retained.coverRounds.length, 1)
		assert.equal(retained.coverRounds[0].title, '汴水长夜')
		const coverPage = await fetch(`${base}/projects/${projectId}/setup/cover`)
		assert.equal(coverPage.status, 200)
		assert.match(await coverPage.text(), /当前封面可能仍显示旧书名/)

		const retried = await send(route, secondCoverInput)
		assert.equal(retried.coverId, firstCover)
		assert.equal(retried.coverRounds.length, 2)
		assert.equal(retried.coverRounds[0].title, '残钟夜渡')
		await send(route, { action: 'chooseCover', roundId: retried.coverRounds[0].id })
		await send(route, { action: 'chooseCover', roundId: firstCover })
		assert.equal((await send(route)).coverId, firstCover)
		const { projects } = await send('/api/projects')
		assert.equal(projects.find(project => project.id === projectId).name, '残钟夜渡')
		await send(route, generate('generateTitles', 123), 400)
		await send(route, generate('generateCover', '长'.repeat(1001), '残钟夜渡'), 400)
		await send(route, { action: 'generateCover', title: '残钟夜渡' }, 400)
		const automaticTitles = await send(route, generate('generateTitles', undefined))
		assert.equal(automaticTitles.titleRounds[0].prompt, '')
		assert.ok(automaticTitles.titleRounds[0].candidates.length >= 2)
		const automaticCover = await send(route, generate('generateCover', '  \n  ', '残钟夜渡'))
		assert.equal(automaticCover.coverRounds[0].prompt, '')
		assert.equal(automaticCover.coverId, firstCover)
		const lastImageCall = database.prepare("SELECT parameters_json FROM ai_call_logs WHERE project_id=? AND purpose='生成书籍封面' ORDER BY id DESC LIMIT 1").get(projectId)
		const imagePrompt = JSON.parse(lastImageCall.parameters_json).input.messages[0].content[0].text
		assert.ok(imagePrompt.includes(chapter.title + '：' + chapter.synopsis.slice(0, 140)))
		assert.ok(imagePrompt.includes(state.plan.synopsis.slice(0, 600)))
		const titleOnlyCover = await send('/api/projects/legacy-book/book-design', generate('generateCover', undefined, '旧版作品'))
		assert.equal(titleOnlyCover.coverRounds[0].title, '旧版作品')
		const titlePage = await fetch(`${base}/projects/${projectId}/setup/title`)
		assert.equal(titlePage.status, 200)
		const titleHtml = await titlePage.text()
		assert.match(titleHtml, /采用书名《汴水长夜》/)
		const home = await fetch(base)
		assert.equal(home.status, 200)
		const homeHtml = await home.text()
		for (const slug of ['title', 'cover']) {
			const link = `href="/projects/${projectId}/setup/${slug}"`
			assert.ok(homeHtml.includes(link), `作品卡片应能直达 ${slug}`)
			assert.ok(titleHtml.includes(link), `作品标题区应能直达 ${slug}`)
		}
		console.log('书名、封面多轮生成与重试回归通过（模拟百炼）。')
	} catch (error) {
		console.error(logs)
		throw error
	} finally {
		database?.close()
		if (server.exitCode === null && server.pid) {
			const exited = once(server, 'exit')
			if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { windowsHide: true })
			else process.kill(-server.pid, 'SIGTERM')
			await exited
		}
		const target = realpathSync(directory)
		assert.equal(path.dirname(target), tempRoot)
		assert.ok(path.basename(target).startsWith('book-design-'))
		rmSync(target, { recursive: true, force: true, maxRetries: 3 })
	}
}
