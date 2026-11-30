import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { existsSync, readFileSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import path from 'node:path'

const base = process.env.TEST_BASE_URL
const dataDir = process.env.HISTORY_DATA_DIR
if (!base || !dataDir) throw new Error('请设置 TEST_BASE_URL 和隔离的 HISTORY_DATA_DIR。')
const relativeDataDir = path.relative(process.cwd(), realpathSync(dataDir))
if (!relativeDataDir.startsWith(`..${path.sep}`)) throw new Error('HISTORY_DATA_DIR 必须位于仓库之外的隔离目录。')
const configPath = path.join(dataDir, 'model-settings.json')
if (existsSync(configPath)) throw new Error('隔离目录内已有模型配置，拒绝覆盖。')

const request = async (route, options = {}) => fetch(`${base}${route}`, options)
const origin = new URL(base).origin
const initial = await request('/api/models')
assert.equal(initial.status, 200)

const payload = { apiKey: 'fixture-secret', writingModel: 'qwen3.8-flash', fastModel: 'qwen3.8-max' }
const denied = await request('/api/models', {
	method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
})
assert.equal(denied.status, 403)

const saved = await request('/api/models', {
	method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(payload),
})
assert.equal(saved.status, 200)
assert.ok(!(await saved.text()).includes(payload.apiKey))
let settings = await (await request('/api/models')).json()
assert.equal(settings.writingModel, payload.writingModel)
assert.equal(settings.fastModel, payload.fastModel)
assert.equal(settings.configured, true)
assert.ok(!JSON.stringify(settings).includes(payload.apiKey))
assert.equal(statSync(configPath).mode & 0o077, 0)
const keepKey = await request('/api/models', {
	method: 'POST', headers: { 'content-type': 'application/json', origin },
	body: JSON.stringify({ ...payload, apiKey: '' }),
})
assert.equal(keepKey.status, 200)
assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).apiKey, payload.apiKey)

const invalid = await request('/api/models', {
	method: 'POST', headers: { 'content-type': 'application/json', origin },
	body: JSON.stringify({ ...payload, writingModel: 'unknown-model' }),
})
assert.equal(invalid.status, 400)
settings = await (await request('/api/models')).json()
assert.equal(settings.writingModel, payload.writingModel)

assert.equal((await request('/api/corpus')).status, 200)
const database = new Database(path.join(dataDir, 'workspace.sqlite'))
const id = `fixture-reader-${process.pid}`
try {
	database.prepare(`INSERT INTO corpus_book(book_id, name, title, category, start_year, end_year, indexed_at)
		VALUES (?, '测试史书', '測試史書', '测试', 1, 2, 'fixture')`).run(id)
	database.prepare(`INSERT INTO corpus_volume(book_id, volume_name, page_key, source_url, oldid, text, text_length, text_sha256, indexed_at)
		VALUES (?, '卷第一', 'fixture', 'https://zh.wikisource.org/wiki/fixture', '123', '測試原文', 4, 'fixture', 'fixture')`).run(id)
	for (const name of ['卷10', '卷2', '卷1']) {
		database.prepare(`INSERT INTO corpus_volume(book_id, volume_name, page_key, source_url, oldid, text, text_length, text_sha256, indexed_at)
			VALUES (?, ?, 'fixture', 'https://zh.wikisource.org/wiki/fixture', '123', '測試原文', 4, 'fixture', 'fixture')`).run(id, name)
	}
	const books = await (await request('/api/corpus')).json()
	assert.ok(books.books.some((book) => book.id === id && book.volumeCount === 4))
	const volumes = await (await request(`/api/corpus?book=${id}`)).json()
	assert.deepEqual(volumes.volumes.map((item) => item.name).filter((name) => /^卷\d/.test(name)), ['卷1', '卷2', '卷10'])
	assert.equal(volumes.volumes[0].text, undefined)
	const volume = await (await request(`/api/corpus?book=${id}&volume=${encodeURIComponent('卷第一')}`)).json()
	assert.equal(volume.volume.text, '測試原文')
	assert.equal(volume.volume.oldid, '123')
	assert.equal((await request(`/api/corpus?book=${id}&volume=missing`)).status, 404)
} finally {
	database.prepare('DELETE FROM corpus_volume WHERE book_id = ?').run(id)
	database.prepare('DELETE FROM corpus_book WHERE book_id = ?').run(id)
	database.close()
}
unlinkSync(configPath)
console.log('settings and corpus browser: PASS')
