// 年号分段解析的单元测试：不建项目、不发请求、不调模型。
// 设置 HISTORY_DATA_DIR 时额外对已索引语料做全量抽查，证明标题能稳定切出年号段。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { UNKNOWN_ERA, eraFromLabel, eraOfYear, eraSegments } from '../src/lib/era-segments.mjs'

// 1. 帝号块＋本纪卷次都要切掉，剩下的才是年号。
assert.equal(eraFromLabel('高祖武皇帝四天監十七年（戊戌，公元五一八年）'), '天監')
assert.equal(eraFromLabel('高祖武皇帝十五中大同元年（丙寅，公元五二六年）'), '中大同')
assert.equal(eraFromLabel('高祖武皇帝十三大同十一年（乙丑，公元五四五年）'), '大同')
assert.equal(eraFromLabel('世祖武皇帝上之下太建元年（己丑，公元五六九年）'), '太建')
assert.equal(eraFromLabel('東昏侯下永元二年（庚辰，公元五零零年）'), '永元')
assert.equal(eraFromLabel('和皇帝中興元年（辛巳，公元五零一年）'), '中興')
// 卷次标记可能连着「之／凡／紀」这类字，剥完才剩下年号。
assert.equal(eraFromLabel('太宗文皇帝下貞觀三年（己丑，公元六二九年）'), '貞觀')

// 2. 年号本身以数字起头时不能误剥：「五鳳」剥掉「五」只剩一个字，说明那不是卷次。
assert.equal(eraFromLabel('孝宣皇帝中五鳳元年（丙子，公元前五七年）'), '五鳳')
assert.equal(eraFromLabel('太祖文皇帝上元嘉元年（甲午，公元五二四年）'), '元嘉')
// 「中大同」的「中」是年号的一部分，不是分卷字。
assert.equal(eraFromLabel('高祖武皇帝十五中大同元年（丙寅，公元五二六年）'), '中大同')

// 3. 认不出来的必须显式失败，不能硬凑一个名字。
assert.equal(eraFromLabel('（戊戌，公元五一八年）'), null)
assert.equal(eraFromLabel(''), null)
assert.equal(eraFromLabel('資治通鑑卷一百四十七'), null)

// 4. 没有年号的在位纪年用帝号分段；本纪的分卷字（文帝前／莽下）不属于名字。
assert.equal(eraFromLabel('赧王二十七年（戊申，公元前二〇三年）'), '赧王')
assert.equal(eraFromLabel('文帝前二年（午，公元前一七八年）'), '文帝')
assert.equal(eraFromLabel('王莽下地皇元年（庚辰，公元二零年）'), '地皇')
assert.equal(eraFromLabel('王莽中始建國元年（己巳，公元九年）'), '始建國')
// 断代史的标题只有「年号＋年次」，没有括号补注，也要认。
assert.equal(eraFromLabel('乾德二年'), '乾德')
assert.equal(eraFromLabel('至元3年'), '至元')
assert.equal(eraFromLabel('太平興國三年'), '太平興國')
// 大中祥符的「中」是年号的一部分，不能当分卷字剥掉。
assert.equal(eraFromLabel('大中祥符三年'), '大中祥符')

// 5. 分段：连续同年号合并，缺条的年份沿用上一段，认不出的单独成段。
const labels = [
	{ year: 518, label: '高祖武皇帝四天監十七年（戊戌，公元五一八年）' },
	{ year: 519, label: '高祖武皇帝五天監十八年（己亥，公元五一九年）' },
	{ year: 520, label: '高祖武皇帝五普通元年（庚子，公元五二零年）' },
	{ year: 522, label: '高祖武皇帝五普通三年（壬寅，公元五二二年）' },
]
const segments = eraSegments(labels, 518, 522)
assert.deepEqual(segments, [
	{ era: '天監', from: 518, to: 519 },
	{ era: '普通', from: 520, to: 522 },
])
assert.equal(eraOfYear(segments, 521)?.era, '普通')
assert.equal(eraOfYear(segments, 600), null)
assert.ok(eraSegments([{ year: 520, label: '没有年号的标题' }], 520, 520)[0].era === UNKNOWN_ERA)
// 只记年次的标题（元史常见）沿用上一段年号，不该切成「年号待补」。
assert.deepEqual(eraSegments([{ year: 1264, label: '至元元年' }, { year: 1265, label: '二年' }], 1264, 1265), [{ era: '至元', from: 1264, to: 1265 }])

console.log('年号分段解析：全部通过。')

// 5. 只读抽查已索引语料：标题解析率与分段数量。
const dataDir = process.env.HISTORY_DATA_DIR || path.join(import.meta.dirname, '..', 'data', 'local')
const file = path.join(dataDir, 'workspace.sqlite')
if (existsSync(file)) {
	const database = new Database(file, { readonly: true })
	const rows = database
		.prepare('SELECT year_label AS label, year_astronomical AS year FROM corpus_entry WHERE year_astronomical IS NOT NULL')
		.all()
	database.close()
	const distinct = new Map()
	for (const row of rows) if (!distinct.has(row.year)) distinct.set(row.year, row.label)
	const parsed = [...distinct.values()].filter((label) => eraFromLabel(label) !== null).length
	const all = eraSegments([...distinct].map(([year, label]) => ({ year, label })), Math.min(...distinct.keys()), Math.max(...distinct.keys()))
	const unknown = all.filter((segment) => segment.era === UNKNOWN_ERA).reduce((sum, segment) => sum + (segment.to - segment.from + 1), 0)
	console.log(`已索引 ${distinct.size} 个年份，标题解析出年号 ${parsed} 个（${((parsed / distinct.size) * 100).toFixed(1)}%），切成 ${all.length} 段，其中「${UNKNOWN_ERA}」覆盖 ${unknown} 年。`)
	if (parsed / distinct.size < 0.8) throw new Error('标题解析率低于 80%，年号分段不可用。')
} else {
	console.log(`未找到 ${file}，跳过语料抽查。`)
}
