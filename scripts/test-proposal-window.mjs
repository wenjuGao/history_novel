// REQ-067 回归：作品完结状态、剧情提案的本段起止与自定义录入。
// 必须在 HISTORY_DATA_DIR 隔离目录上运行（脚本自造一本测试史书，不依赖真实语料索引）。
// 未设置 TEST_BASE_URL 时脚本自己起一台挂了假模型端点的服务，模型请求全部由本机拦截，不外呼真实百炼。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import Database from 'better-sqlite3'

const dataDir = process.env.HISTORY_DATA_DIR
if (!dataDir) {
	console.error('必须设置 HISTORY_DATA_DIR 指向隔离数据目录，避免把测试数据写进真实工作区。')
	process.exit(1)
}

const requestLog = path.join(os.tmpdir(), `proposal-window-requests-${process.pid}.log`)
const port = Number(process.env.TEST_PORT ?? 3118)
let baseUrl = process.env.TEST_BASE_URL
let server

async function startFixtureServer() {
	baseUrl = `http://127.0.0.1:${port}`
	server = spawn(
		process.execPath,
		[
			'--import',
			new URL('./lib/fake-profile-provider.mjs', import.meta.url).href,
			'node_modules/next/dist/bin/next',
			'dev',
			'--hostname',
			'127.0.0.1',
			'--port',
			String(port),
		],
		{
			cwd: process.cwd(),
			detached: process.platform !== 'win32', windowsHide: true,
			env: {
				...process.env,
				HISTORY_TEST_BUILD: '1',
				HISTORY_DATA_DIR: dataDir,
				EVENT_FIRST_FIXTURE: '1',
				EVENT_FIRST_REQUEST_LOG: requestLog,
				DASHSCOPE_API_KEY: 'fixture-only',
				BAILIAN_BASE_URL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
				NEXT_TELEMETRY_DISABLED: '1',
			},
			stdio: ['ignore', 'pipe', 'pipe'],
		},
	)
	let logs = ''
	await new Promise((resolve, reject) => {
		const deadline = setTimeout(() => reject(new Error(`假模型服务启动超时：${logs}`)), 120000)
		const capture = (chunk) => {
			logs = (logs + chunk.toString()).slice(-8000)
			if (logs.includes('Ready in')) {
				clearTimeout(deadline)
				resolve()
			}
		}
		server.stdout.on('data', capture)
		server.stderr.on('data', capture)
		server.once('exit', (code) => {
			clearTimeout(deadline)
			reject(new Error(`假模型服务提前退出：${code}\n${logs}`))
		})
	})
}

function fixtureRequests() {
	if (server === undefined || !existsSync(requestLog)) return null
	return readFileSync(requestLog, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line))
}

if (!baseUrl) await startFixtureServer()
const base = baseUrl

let database

function hasTable(name) {
	return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
}

const bookId = 'test-proposal-window'
const volumeName = '卷第一'
const now = new Date().toISOString()

// 三条分属不同年份的记事：本段区间要能只圈住其中一段。
const entries = [
	{ key: 'w1', year: 801, label: '元年', text: '李文性仁恕，單騎入壘，謂眾曰：「止殺，吾不忍也。」', modern: '李文本性仁厚，曾单骑进入敌垒，对众人说：只准止杀，我不忍心伤人。', names: ['李文'] },
	{ key: 'w2', year: 802, label: '二年', text: '二年，李文與賊戰于野，切諫，軍遂還。', modern: '二年，李文与贼军在野外交战，他又恳切进谏，军队于是撤回。', names: ['李文'] },
	{ key: 'w3', year: 803, label: '三年', text: '三年，王某守太原，募饑民萬口以實邊。', modern: '三年，王某镇守太原，招募饥民上万以实边疆。', names: ['王某'] },
]
const volumeText = entries.map((entry) => entry.text).join('\n')

async function call(route, body, expected = 200, method) {
	const isGet = body === undefined
	const response = await fetch(`${base}${route}`, {
		method: isGet ? 'GET' : method ?? 'POST',
		headers: { origin: base, 'content-type': 'application/json' },
		body: isGet ? undefined : JSON.stringify(body),
	})
	const raw = await response.text()
	let data
	try {
		data = raw ? JSON.parse(raw) : {}
	} catch {
		assert.fail(`${route} -> HTTP ${response.status} 非 JSON 响应：${raw.slice(0, 400)}`)
	}
	assert.equal(response.status, expected, `${route} -> ${JSON.stringify(data)}`)
	return data
}

function seedCorpus() {
	database.exec('PRAGMA foreign_keys = OFF')
	database
		.prepare(
			`INSERT OR REPLACE INTO corpus_book(book_id, name, title, category, start_year, end_year, coverage_precision, volume_count, page_count, complete, report_sha256, indexed_at)
			 VALUES (?, ?, ?, '正史', 800, 810, 'exact', 1, 1, 1, '', ?)`,
		)
		.run(bookId, '測試本段提案書', '測試本段提案書', now)
	database
		.prepare(
			`INSERT OR REPLACE INTO corpus_volume(book_id, volume_name, page_key, source_url, oldid, text, text_length, text_sha256, collected_at, indexed_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		.run(bookId, volumeName, 'pw1', `${base}/test`, '1', volumeText, [...volumeText].length, createHash('sha256').update(volumeText).digest('hex'), now, now)
	for (const entry of entries) {
		database
			.prepare(
				`INSERT OR REPLACE INTO corpus_entry(entry_key, book_id, volume_name, year_astronomical, year_label, sequence, period, text, has_death, year_precision, source_url, indexed_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'exact', ?, ?)`,
			)
			.run(entry.key, bookId, volumeName, entry.year, entry.label, Number(entry.key.slice(1)), '唐', entry.text, 0, `${base}/test`, now)
		database.prepare('UPDATE corpus_entry SET text_modern = ? WHERE entry_key = ?').run(entry.modern, entry.key)
		database.prepare('DELETE FROM corpus_entry_person WHERE entry_key = ?').run(entry.key)
		for (const name of entry.names) database.prepare('INSERT INTO corpus_entry_person(entry_key, name, is_death) VALUES (?, ?, 0)').run(entry.key, name)
	}
	database.prepare('INSERT OR REPLACE INTO corpus_state(kind, sha256, rows, built_at, notes) VALUES (?, ?, ?, ?, ?)').run('years', '', 3, now, 'test-proposal-window')
	database.prepare('INSERT OR REPLACE INTO corpus_state(kind, sha256, rows, built_at, notes) VALUES (?, ?, ?, ?, ?)').run('corpus', '', 1, now, 'test-proposal-window')
	database.exec('PRAGMA foreign_keys = ON')
}

function clearCorpus() {
	database.prepare('DELETE FROM corpus_entry_person WHERE entry_key IN (SELECT entry_key FROM corpus_entry WHERE book_id = ?)').run(bookId)
	database.prepare('DELETE FROM corpus_entry WHERE book_id = ?').run(bookId)
	database.prepare('DELETE FROM corpus_volume WHERE book_id = ?').run(bookId)
	database.prepare('DELETE FROM corpus_book WHERE book_id = ?').run(bookId)
}

let projectId
let failure

try {
	// 先打一次接口，让服务端把隔离库的表结构建好，脚本再直接写测试语料。
	await call('/api/projects')
	database = new Database(path.join(dataDir, 'workspace.sqlite'))
	database.pragma('foreign_keys = ON')
	database.pragma('busy_timeout = 5000')
	seedCorpus()
	const project = await call('/api/projects', { name: `本段提案測試-${Date.now()}` }, 201)
	projectId = project.project.id
	assert.equal(project.project.status, 'serializing', '新建作品默认未完结')

	await call('/api/projects/' + projectId + '/scope', { startYear: 800, endYear: 810, region: '唐' }, 200, 'PUT')
	await call(`/api/projects/${projectId}/events`, {
		action: 'adoptMany',
		items: entries.map((entry) => ({ key: `corpus:${entry.key}`, confirmed: true })),
	})
	const events = await call(`/api/projects/${projectId}/events`)
	assert.equal(events.events.length, 3, JSON.stringify(events.events.map((item) => item.title)))

	// 1. 未设区间：提案吃全部已采用事件，编号 E1..E3 按年代排。
	const initial = await call(`/api/projects/${projectId}/proposals`)
	assert.equal(initial.window, null, '默认不设本段区间')
	assert.equal(initial.completed, false)
	assert.equal(initial.totalEvents, 3)
	assert.deepEqual(initial.evidence.map((item) => item.id), ['E1', 'E2', 'E3'])
	const full = await call(`/api/projects/${projectId}/proposals`, { action: 'local' })
	assert.equal(full.proposals.length, 3)
	assert.match(full.proposals[0].title, /801.*803/, `无区间时主线跨全段：${full.proposals[0].title}`)
	assert.equal(full.proposals[0].brief, '', '未录入时提案不带录入内容')

	// 2. 选定后改区间：依据变了，旧提案过期，选定被拦下（REQ-050 同一口径）。
	await call(`/api/projects/${projectId}/proposals`, { action: 'select', slot: 1 })
	const narrowed = await call(`/api/projects/${projectId}/proposals`, { action: 'window', startYear: 802, endYear: 803, brief: '' })
	assert.deepEqual(narrowed.window, { startYear: 802, endYear: 803 })
	assert.deepEqual(
		narrowed.evidence.map((item) => item.id),
		['E1', 'E2'],
		'区间内重新编号：本段第一条是 E1',
	)
	assert.equal(narrowed.evidence[0].start, 802)
	const afterWindow = await call(`/api/projects/${projectId}/proposals`)
	assert.equal(afterWindow.totalEvents, 3, '全量条数与入提案条数分开回显')
	assert.equal(afterWindow.evidence.length, 2)
	assert.notEqual(afterWindow.inputHash, initial.inputHash, '区间变化即输入版本变化')
	const staleSelect = await call(`/api/projects/${projectId}/proposals`, { action: 'select', slot: 2 }, 409)
	assert.match(staleSelect.error, /史实已变化/)

	// 3. 区间校验：颠倒、超出范围仍拒绝，未采用史实的区间可以先规划。
	assert.match((await call(`/api/projects/${projectId}/proposals`, { action: 'window', startYear: 805, endYear: 801 }, 400)).error, /不能晚于结束年份/)
	assert.match((await call(`/api/projects/${projectId}/proposals`, { action: 'window', startYear: 900, endYear: 905 }, 400)).error, /重叠/)
	await call(`/api/projects/${projectId}/proposals`, { action: 'window', startYear: 806, endYear: 810 })
	assert.deepEqual((await call(`/api/projects/${projectId}/proposals`)).evidence, [])
	assert.match((await call(`/api/projects/${projectId}/proposals`, { action: 'window', startYear: 802 }, 400)).error, /同时填写/)

	// 4. 本地提案吃本段事件，并把自定义录入落进三份草稿。
	// 先撤掉第 2 步选定的那份：重生成只替换未采用的槽位，选定中的那份要保持不动。
	await call(`/api/projects/${projectId}/proposals`, { action: 'unselect', slot: 1 })
	const briefed = '本段只写到李文止杀\n主线落在一个中层文官的取舍上'
	const local = await call(`/api/projects/${projectId}/proposals`, { action: 'local', startYear: 802, endYear: 803, brief: briefed })
	assert.equal(local.proposals.length, 3)
	for (const proposal of local.proposals) {
		assert.equal(proposal.brief, briefed, '提案要留档生成当时的录入')
		assert.deepEqual(proposal.evidence, ['E1', 'E2'], `录入不改变依据范围：${JSON.stringify(proposal.evidence)}`)
	}
	assert.match(local.proposals[0].title, /依作者录入/)
	assert.match(local.proposals[0].title, /802.*803/, `标题只覆盖本段年份：${local.proposals[0].title}`)
	assert.ok(!local.proposals[0].mainLine.includes('801'), `主线不得再引用区间外年份：${local.proposals[0].mainLine}`)
	assert.match(local.proposals[0].mainLine, /作者录入：本段只写到李文止杀；主线落在一个中层文官的取舍上。/)
	assert.ok(local.proposals[0].conflicts.some((item) => item.includes('中层文官')), JSON.stringify(local.proposals[0].conflicts))
	assert.match(local.proposals[1].synopsis, /作者录入/)
	assert.ok(local.proposals[1].fiction.some((item) => item.includes('作者录入')), JSON.stringify(local.proposals[1].fiction))
	assert.match(local.proposals[2].mainLine, /收束按录入方向/)
	assert.ok(local.proposals[2].conflicts[0].includes('本段只写到李文止杀'), JSON.stringify(local.proposals[2].conflicts))
	// 录入只影响方向，不改已保存区间；生成后区间与录入都留在库里。
	const savedWindow = await call(`/api/projects/${projectId}/proposals`)
	assert.deepEqual(savedWindow.window, { startYear: 802, endYear: 803 })
	assert.equal(savedWindow.brief, briefed)

	// 5. 模型路径：录入与本段进预览外发内容与估算，预览仍不发请求。
	const preview = await call(`/api/projects/${projectId}/proposals`, { brief: '换个方向：以王某为主线' })
	assert.equal(preview.dryRun, true)
	assert.equal(preview.prompt.user.authorBrief, '换个方向：以王某为主线')
	assert.deepEqual(preview.prompt.user.segment, { startYear: 802, endYear: 803 })
	assert.match(preview.prompt.user.instructions, /只规划 802 至 803 年这一段/)
	assert.ok(preview.prompt.system.includes('authorBrief'), '系统提示词要说明录入怎么用')
	assert.deepEqual(preview.prompt.user.adoptedEvents.map((item) => item.id), ['E1', 'E2'])
	assert.ok(preview.estimate.inputTokenAllowance > 0)
	assert.deepEqual(fixtureRequests() ?? [], [], '本地拼装与预览都不该发出模型请求')

	// 6. 完结作品：区间锁定，但录入与本地提案仍可用。
	await call(`/api/projects/${projectId}/status`, { status: 'completed' }, 200, 'PUT')
	assert.equal((await call(`/api/projects/${projectId}/status`)).status, 'completed')
	assert.equal((await call(`/api/projects/${projectId}/proposals`)).completed, true)
	assert.match((await call(`/api/projects/${projectId}/proposals`, { action: 'window', startYear: 801, endYear: 803 }, 409)).error, /已标记完结/)
	assert.match((await call(`/api/projects/${projectId}/proposals`, { action: 'local', startYear: null, endYear: null }, 409)).error, /已标记完结/)
	assert.deepEqual((await call(`/api/projects/${projectId}/proposals`)).window, { startYear: 802, endYear: 803 }, '被拒的改动不生效')
	const completedLocal = await call(`/api/projects/${projectId}/proposals`, { action: 'local', brief: '完结后仍可改录入' })
	assert.equal(completedLocal.proposals[0].brief, '完结后仍可改录入')
	assert.equal((await call(`/api/projects/${projectId}/proposals`)).brief, '完结后仍可改录入')
	assert.deepEqual((await call(`/api/projects/${projectId}/proposals`)).window, { startYear: 802, endYear: 803 }, '只回传录入时不动已保存区间')

	// 7. 撤回连载中并清空区间：回到全部已采用事件，编号恢复 E1..E3。
	await call(`/api/projects/${projectId}/status`, { status: 'serializing' }, 200, 'PUT')
	const cleared = await call(`/api/projects/${projectId}/proposals`, { action: 'window', startYear: null, endYear: null, brief: '' })
	assert.equal(cleared.window, null)
	assert.equal(cleared.brief, '', '清空区间不动录入，此处是显式清录入')
	assert.deepEqual(
		cleared.evidence.map((item) => item.id),
		['E1', 'E2', 'E3'],
	)
	assert.match((await call(`/api/projects/${projectId}/proposals`, { action: 'window', startYear: 802, endYear: '', brief: '' }, 400)).error, /同时填写/)

	console.log('本段提案回归通过：完结状态锁定区间、起止分段重排证据编号、自定义录入同时作用于本地与模型提案。')
} catch (error) {
	failure = error
	throw error
} finally {
	if (projectId) {
		await fetch(`${base}/api/projects/${projectId}`, { method: 'DELETE', headers: { origin: base } }).catch(() => undefined)
		database?.prepare('DELETE FROM projects WHERE id = ?').run(projectId)
	}
	if (database) {
		if (hasTable('corpus_entry')) clearCorpus()
		database.close()
	}
	if (server) {
		try {
			if (process.platform === 'win32') spawnSync('taskkill', ['/PID',String(server.pid),'/T','/F'],{windowsHide:true})
			else process.kill(-server.pid, 'SIGTERM')
		} catch {
			server.kill('SIGTERM')
		}
		await new Promise((resolve) => {
			server.once('exit', resolve)
			setTimeout(resolve, 5000)
		})
		rmSync(requestLog, { force: true })
	}
	if (failure) console.error(failure instanceof Error ? failure.message : failure)
}
