import { openDatabase } from './lib/db.mjs'
import { corpusBooks, astronomicalYear } from '../src/lib/corpus-books.mjs'
import { parseYearHeading, ganzhiOf } from '../src/lib/corpus-years.mjs'
import { buildEraIndex, deriveErasFromLabels, mergeEras, findEraRefs, parseEraHeading, resolveHeading, isEraLineNoise } from '../src/lib/reign-eras.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'

const argv = process.argv.slice(2)
if (argv.includes('--help')) {
	console.log('用法：npm run corpus:eras -- [--write]')
	console.log('整理表（data/catalog/reign-eras-seed.json）＋《资治通鉴》年纪标题派生 → data/catalog/reign-eras.json，并跑五道校验。零 Token。')
	process.exit(0)
}
const write = argv.includes('--write')

const root = path.resolve(import.meta.dirname, '..')
const seed = JSON.parse(readFileSync(path.join(root, 'data/catalog/reign-eras-seed.json'), 'utf8'))
const { database } = openDatabase()
const eraBooks = ['songshi', 'liaoshi', 'jinshi', 'yuanshi', 'mingshi']

//〔一〕底料自检：通鉴年纪标题自带的干支与公元注记是否自洽。
const labels = database.prepare('SELECT DISTINCT year_label AS label, year_astronomical AS year FROM corpus_entry').all()
let labelParsed = 0
let labelGanzhiMismatch = 0
for (const row of labels) {
	const heading = parseYearHeading(row.label ?? '')
	if (!heading) continue
	labelParsed += 1
	if (heading.ganzhi && heading.ganzhiMatches === false) labelGanzhiMismatch += 1
}

//〔二〕派生表与整理表：同名不同起年属于两个政权复用，不算冲突；只有通鉴写到的年数超出表内起讫才是错。
const { derived, dropped } = deriveErasFromLabels(labels)
const { merged, conflicts } = mergeEras({ curated: seed.eras, derived })
const eraIndex = buildEraIndex(merged)

//〔三〕干支自证：年号纪年之后紧跟「歲某」「歲在某」或「某歲」才算同年自述。
// 「大中祥符三年丙申，京師雨雹」的丙申是日子不是年，因此裸干支一律不取。
//〔四〕时长回表：正文里该年号出现过的最大年数不得超过表内起讫时长（比对解析命中的那一条，同名另政权的年号不算）。
//〔五〕覆盖缺口：标题里出现、但表内认不出的年号，逐条列出供补表。
const GANZHI = '[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]'
const SUITE = new RegExp(`^.{0,3}(?:歲在|歲)(${GANZHI})`)
const SUITE_AFTER = new RegExp(`^(${GANZHI})歲`)
const ganzhiChecked = { passed: 0, failed: 0, samples: [] }
const confirmed = new Set()
const headingMax = new Map()
const unresolved = new Map()
const usedEras = new Map()
for (const bookId of eraBooks) {
	const book = corpusBooks.find((item) => item.id === bookId)
	if (!book) continue
	const window = [astronomicalYear(book.startYear), astronomicalYear(book.endYear)]
	const volumes = database.prepare('SELECT volume_name AS volumeName, text FROM corpus_volume WHERE book_id = ? ORDER BY volume_name').all(bookId)
	for (const volume of volumes) {
		for (const line of volume.text.split('\n')) {
			const text = line.trim()
			if (text.length < 4 || text.length > 240 || isEraLineNoise(text)) continue
			for (const ref of findEraRefs(text, eraIndex, { window })) {
				usedEras.set(ref.name, (usedEras.get(ref.name) ?? 0) + 1)
				const key = `${book.name}｜${ref.era.polity}｜${ref.name}`
				headingMax.set(key, Math.max(headingMax.get(key) ?? 0, ref.number))
				const num = /^[之]?([〇○零一二三四五六七八九十百]|元)年/.exec(text.slice(ref.at + ref.name.length))
				// 只在同一句里找干支：跨过句号，「歲某」说的就是另一件事了。
				const tail = text.slice(ref.at + ref.name.length + (num ? num[0].length : 0), ref.at + ref.name.length + (num ? num[0].length : 0) + 10).split(/[。；]/)[0]
				const stated = SUITE.exec(tail)?.[1] ?? SUITE_AFTER.exec(tail)?.[1]
				if (!stated) continue
				const expected = ref.era.start + ref.number - 1
				if (stated === ganzhiOf(expected)) {
					ganzhiChecked.passed += 1
					confirmed.add(`${ref.name}@${ref.era.start}`)
				} else {
					ganzhiChecked.failed += 1
					if (ganzhiChecked.samples.length < 12) ganzhiChecked.samples.push({ book: book.name, volume: volume.volumeName, era: ref.name, number: ref.number, year: expected, stated, line: text.slice(0, 60) })
				}
			}
			if (text.length <= 12) {
				const heading = parseEraHeading(text)
				if (!heading) continue
				const found = resolveHeading(eraIndex, heading, { window })
				if (!found) {
					const key = `${book.name}　${heading.name}`
					unresolved.set(key, (unresolved.get(key) ?? 0) + 1)
				} else {
					const key = `${book.name}｜${found.era.polity}｜${found.name}`
					headingMax.set(key, Math.max(headingMax.get(key) ?? 0, heading.number ?? 1))
				}
			}
		}
	}
}

const durationProblems = []
for (const [key, maxNumber] of headingMax) {
	const [bookName, polity, name] = key.split('｜')
	const era = merged.find((item) => (item.name === name || item.alias === name) && (item.polity ?? '') === polity && item.end != null)
	if (!era || era.source === 'tongjian') continue
	if (maxNumber > era.end - era.start + 2) durationProblems.push({ book: bookName, name, polity: era.polity, maxNumber, span: era.end - era.start + 1, start: era.start })
}

console.log(`整理表 ${seed.eras.length} 条＋通鉴派生 ${derived.length} 条（切分不出年号 ${dropped.filter((d) => d.reason === 'no-era-token').length} 条、起点打架 ${dropped.filter((d) => d.reason === 'multiple-starts').length} 条）→ 合并 ${merged.length} 条`)
console.log(`〔一〕通鉴年纪标题：可解析 ${labelParsed}/${labels.length}，干支与公元不符 ${labelGanzhiMismatch} 条`)
console.log(`〔二〕通鉴年数超出整理表起讫：${conflicts.length ? '' : '无'}`)
for (const conflict of conflicts.slice(0, 12)) console.log(`　　${conflict.name}（${conflict.start}）：表内末年 ${conflict.curated} ↔ 通鉴見 ${conflict.derived}`)
console.log(`〔三〕「歲某」干支自证：符合 ${ganzhiChecked.passed} 处、不符 ${ganzhiChecked.failed} 处（不符多为列传追述或年号复用，只作线索，不据此改表）`)
for (const sample of ganzhiChecked.samples) console.log(`　　不符 ${sample.book} ${sample.volume} ${sample.era}${sample.number}年→${sample.year}，文中記「歲${sample.stated}」｜${sample.line}`)
console.log(`〔四〕正文年数超出表内时长：${durationProblems.length ? '' : '无'}`)
for (const problem of durationProblems.slice(0, 15)) console.log(`　　${problem.book} ${problem.polity} ${problem.name} 見 ${problem.maxNumber} 年，表内只 ${problem.span} 年（${problem.start}）`)
console.log(`〔五〕标题中表内认不出的年号：${unresolved.size} 种；正文命中年号 ${usedEras.size} 个；干支自证通过 ${confirmed.size} 条`)
for (const [name, count] of [...unresolved.entries()].sort((a, b) => b[1] - a[1]).slice(0, 45)) console.log(`　　${name}　${count}`)

for (const era of merged) {
	if (era.verified !== 'tongjian' && confirmed.has(`${era.name}@${era.start}`)) era.verified = 'ganzhi'
}

if (write) {
	const payload = {
		schemaVersion: 1,
		generatedAt: new Date().toISOString(),
		sourceSeed: 'data/catalog/reign-eras-seed.json',
		note: seed.note,
		verification: {
			tongjianLabelsParsed: labelParsed,
			tongjianLabelsTotal: labels.length,
			tongjianGanzhiMismatch: labelGanzhiMismatch,
			overruns: conflicts,
			ganzhi: { passed: ganzhiChecked.passed, failed: ganzhiChecked.failed, confirmedEras: confirmed.size },
			durationProblems,
			unresolvedHeadings: Object.fromEntries(unresolved),
		},
		eras: merged,
	}
	payload.sha256 = createHash('sha256').update(JSON.stringify(payload.eras)).digest('hex')
	writeFileSync(path.join(root, 'data/catalog/reign-eras.json'), JSON.stringify(payload, null, '\t') + '\n', 'utf8')
	console.log(`已写入 data/catalog/reign-eras.json（${merged.length} 条，sha256 ${payload.sha256.slice(0, 12)}）`)
} else {
	console.log('未加 --write，只出报告，不写表。')
}
