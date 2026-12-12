import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { logAiCall } from '../src/lib/ai-call-log.mjs'

test('请求先登记，凭证脱敏，结束后更新同一条记录', async (t) => {
	const db = new Database(':memory:')
	t.after(() => db.close())
	db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('book')")
	db.exec(readFileSync(new URL('../src/lib/migrations/019-ai-call-logs.sql', import.meta.url), 'utf8'))
	const rows = () => db.prepare('SELECT * FROM ai_call_logs ORDER BY id').all()
	const apiKey = 'fixture-private-value'
	const context = { projectId: 'book', purpose: '测试生成', apiKey }
	const parameters = {
		model: 'test', max_tokens: 1200, messages: [{ role: 'user', content: '原始提示词 ' + apiKey }],
		headers: { Authorization: 'Bearer fixture-token' }, nested: { api_key: 'private-field' },
	}
	const response = { id: 'request-1', usage: { prompt_tokens: 12, completion_tokens: 34 }, content: '响应正文' }
	const result = await logAiCall(db, context, parameters, async body => {
		assert.equal(rows()[0].status, 'running')
		assert.equal(body.messages[0].content, '原始提示词 ' + apiKey)
		return response
	})
	assert.equal(result, response)
	const [row] = rows()
	assert.equal(row.status, 'success')
	assert.equal(row.request_id, 'request-1')
	assert.equal(row.completion_tokens, 34)
	assert.equal(JSON.parse(row.parameters_json).max_tokens, 1200)
	assert.match(row.parameters_json, /原始提示词/)

	const failure = Object.assign(new Error(apiKey), { status: 429 })
	await assert.rejects(logAiCall(db, context, parameters, async () => { throw failure }), error => error === failure)
	assert.equal(rows().length, 2)
	assert.equal(rows()[1].error_summary, 'HTTP 429')
	assert.doesNotMatch(JSON.stringify(rows()), /fixture-private-value|fixture-token|private-field|响应正文/)
	db.exec("DELETE FROM projects WHERE id='book'")
	assert.equal(rows().length, 0)
})
