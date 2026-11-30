// 年纪锚点解析的单元测试：不建项目、不发请求、不调模型。
// 设置 HISTORY_DATA_DIR 时额外对隔离目录里已索引的语料做只读抽查，证明记事能回到卷原文。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
	birthFromAge,
	buildNameIndex,
	buildProfile,
	clipText,
	coreInterval,
	deathMarkerAt,
	ganzhiOf,
	indexVolume,
	parseChineseYear,
	parseYearHeading,
} from '../src/lib/corpus-years.mjs'
import {
	buildEraIndex,
	findEraRefs,
	indexEraVolume,
	isEraLineNoise,
	parseEraHeading,
	resolveEraYear,
	resolveGanzhiYear,
	timeOpenerShare,
} from '../src/lib/reign-eras.mjs'

// 1. 中文纪年数字：逐位、十进制与两种「零」都要能解析，非数字必须拒绝。
assert.equal(parseChineseYear('一一六'), 116)
assert.equal(parseChineseYear('三六八'), 368)
assert.equal(parseChineseYear('三十五'), 35)
assert.equal(parseChineseYear('三百零七'), 307)
assert.equal(parseChineseYear('三百〇七'), 307)
assert.equal(parseChineseYear('元初三年'), null, '混入非数字要拒绝')

// 2. 年纪标题：公元／西元／公元前、嵌套括号都要认；公元前存天文纪年负值；干支只作软校验。
assert.deepEqual(parseYearHeading('孝安皇帝元初三年（丙辰，公元一一六年）'), {
	year: 116,
	label: '孝安皇帝元初三年（丙辰，公元一一六年）',
	ganzhi: '丙辰',
	ganzhiMatches: ganzhiOf(116) === '丙辰',
})
assert.equal(parseYearHeading('顯王元年〈癸丑，西元前三六八年〉').year, -367, '公元前 368 年＝天文纪年 -367')
assert.equal(parseYearHeading('威烈王二十三年〈（壬辰，公元前四〇三年）〉').year, -402, '嵌套括号与「公元前」都要命中')
assert.equal(parseYearHeading('襄王元年〈（庚寅，後漢九二三年）〉'), null, '只用朝代年号「後漢九二三」不构成绝对纪年')
assert.equal(parseYearHeading('襄王元年〈（庚寅，後漢西元九二三年）〉').year, 923, '带「西元」的绝对纪年以公元数为准')
assert.equal(parseYearHeading(`威烈王二十三年${'甲'.repeat(60)}（辛未，公元前四〇三年）`), null, '超过 60 字的行不当作年纪锚点')
assert.equal(parseYearHeading('孝安皇帝永初三年（庚寅，公元一一九年）').ganzhiMatches, false, '干支与公元数不一致要标出来，仍以公元数为准')

// 3. 死亡标记：只认「人名＋少量虚字＋死亡词」的主语句式，追述、旁人死、非人物崩卒都不算。
assert.equal(deathMarkerAt('曹操病卒于洛陽', 2)?.marker, '卒')
assert.equal(deathMarkerAt('諸葛亮卒于五丈原', 3)?.marker, '卒')
assert.equal(deathMarkerAt('曹操當死數矣', 2), null, '裸「死」不作标记，避免「當死」「不死」误判')
assert.equal(deathMarkerAt('聞孫策死于江東', 3), null, '「聞…死」是追述他人')
assert.equal(deathMarkerAt('山崩地裂', 0), null, '山崩不是人物死亡')
assert.equal(deathMarkerAt('士卒崩壞', 2), null, '士卒的「卒」与崩壞都不是死亡')
assert.equal(deathMarkerAt('曹操誅之', 2), null, '「誅之」的对象是别人，不是本人死亡')

// 4. 年龄记注只能推近似生年，没有年龄就不编造。
assert.equal(birthFromAge('諸葛亮年十七歲', 3, 190), 174)
assert.equal(birthFromAge('諸葛亮少時人莫之異也', 3, 190), null)

// 5. 活动区间：后世追述要被修剪，记事稀疏时不能塌成一年。
const trimmed = coreInterval([184, 189, 192, 196, 200, 204, 208, 213, 216, 220, 280, 417], { window: 30 })
assert.ok(trimmed.start >= 184 && trimmed.end <= 220, `种子窗口之外应视为追述：${JSON.stringify(trimmed)}`)
assert.equal(trimmed.trimmed, true)
assert.deepEqual(coreInterval([184, 200, 216]), { start: 184, end: 216, outside: 0, trimmed: false }, '记事太少时不修剪，交人工核对')

// 6. 卷内定年：标题之下的记事带绝对年份，卷末纪年带给下一卷；截断只落在句读处。
const volumeText = ['威烈王二十三年〈（壬辰，公元前四〇三年）〉', '初命晉大夫魏斯、趙籍、韓虔為諸侯。', '（甲辰，公元前四〇七年）', '子夏之晉，過衛。'].join('\n')
const parsedVolume = indexVolume(volumeText, buildNameIndex(['子夏', '魏斯']), { carryYear: -410, carryLabel: '承接前卷' })
assert.equal(parsedVolume.entries.length, 2)
assert.equal(parsedVolume.entries[0].year, -402)
assert.deepEqual(parsedVolume.entries[0].names, ['魏斯'])
assert.equal(parsedVolume.entries[1].year, -406)
assert.equal(parsedVolume.carryYear, -406, '卷末纪年要带给下一卷')
const longText = `${'漢初天下未定'.repeat(5)}，${'乙'.repeat(80)}。`
assert.equal(clipText(longText, 60), longText.slice(0, 31), '截断必须停在句读处，保证仍是原文子串')

// 7. 人物年份档案：卒年把活动区间收住，追述单列，事迹带回出处卷。
const profile = buildProfile(
	'諸葛亮',
	[
		{ year: 200, yearPrecision: 'exact', text: '諸葛亮居襄陽，好為《管晏》。', names: ['諸葛亮'], deaths: [], volumeName: '卷六十二', sourceUrl: 'u' },
		{ year: 207, yearPrecision: 'exact', text: '諸葛亮字孔明，琅琊人。', names: ['諸葛亮'], deaths: [], volumeName: '卷六十五', sourceUrl: 'u' },
		{ year: 225, yearPrecision: 'exact', text: '諸葛亮南征，七擒七縱。', names: ['諸葛亮'], deaths: [], volumeName: '卷七十', sourceUrl: 'u' },
		{ year: 234, yearPrecision: 'exact', text: '諸葛亮卒于軍，後主斂髮殤之。', names: ['諸葛亮'], deaths: [{ name: '諸葛亮', marker: '卒' }], volumeName: '卷七十三', sourceUrl: 'u' },
		{ year: 904, yearPrecision: 'exact', text: '人談諸葛亮之忠。', names: ['諸葛亮'], deaths: [], volumeName: '卷二六五', sourceUrl: 'u' },
	],
	{ deedsLimit: 5 }
)
assert.equal(profile.death, 234)
assert.equal(profile.lastYear, 234, '卒年之后的记事只能是追述，活动区间不得晚于卒年')
assert.equal(profile.firstYear, 200)
assert.equal(profile.laterMentions, 1)
assert.equal(profile.birth, null, '没有「年若干歲」时生年留空，不用活动年份代填')
assert.equal(profile.deeds.length, 4)
assert.ok(profile.deeds.every((deed) => deed.year >= 200 && deed.year <= 234), '事迹只取活动区间内的记事')
assert.ok(profile.deeds.every((deed) => deed.volume), '事迹必须带回可核对的出处卷')

// 8. 年号表查询：正史本纪没有公元注记，定年全靠这张表，因此同名异政权、超出时长、窗口外都要有明确行为。
const eraIndex = buildEraIndex([
	{ name: '開寶', polity: '宋', start: 968, end: 976, verified: 'tongjian' },
	{ name: '太平興國', polity: '宋', start: 976, end: 984, verified: 'tongjian' },
	{ name: '紹興', polity: '宋', start: 1131, end: 1162, verified: 1 },
	{ name: '永樂', polity: '明', start: 1403, end: 1424, verified: 1 },
	{ name: '正統', polity: '明', start: 1436, end: 1449, verified: 1 },
	{ name: '景泰', polity: '明', start: 1450, end: 1457, verified: 1 },
	{ name: '崇禎', polity: '明', start: 1628, end: 1644, verified: 1 },
	{ name: '至元', polity: '元', start: 1264, end: 1294, verified: 1 },
	{ name: '至元', polity: '元', start: 1335, end: 1340, verified: 1 },
	{ name: '泰和', polity: '金', start: 1201, end: 1208, verified: 1 },
])
assert.deepEqual(parseEraHeading('開寶五年'), { name: '開寶', number: 5, kind: 'year' })
assert.deepEqual(parseEraHeading('顯德年間'), { name: '顯德', number: null, kind: 'range' }, '只给年号范围的标题也认，年数留给正文')
assert.equal(parseEraHeading('開寶五年，帝謂宰相曰'), null, '带句读的行不是年纪标题')
assert.equal(parseEraHeading('太祖聖神恭肅文武孝皇帝下顯德三年（丙辰，公元九五六年）'), null, '通鉴那种带公元注记的长标题归 absolute 通道')
assert.equal(resolveEraYear(eraIndex, '至元', 6, { contextYear: 1338 })?.year, 1340, '同一年号两次启用，取离上下文最近的一次')
assert.equal(resolveEraYear(eraIndex, '至元', 6, { contextYear: 1270 })?.year, 1269, '上下文在世祖朝时应落在世祖至元')
assert.equal(resolveEraYear(eraIndex, '至元', 11, { contextYear: 1338 })?.year, 1274, '惠宗至元写不到十一年，只能回到世祖朝')
assert.equal(resolveEraYear(eraIndex, '泰和', 20, { window: [1100, 1300] }), null, '超出该年号时数的年数不能强行落年')
assert.equal(resolveEraYear(eraIndex, '紹興', 3, { window: [960, 1100] }), null, '书目年代窗口之外的同名年号一律弃记')
assert.equal(resolveEraYear(eraIndex, '崇禎', 17, { window: [1600, 1700] })?.year, 1644)
assert.deepEqual(findEraRefs('知紹興府事，二年，大饑。', eraIndex, { window: [1100, 1200] }), [], '地名「紹興府」不是纪年')
assert.equal(findEraRefs('紹興三年，張浚知宣州事。', eraIndex, { window: [1100, 1200] })[0]?.year, 1133)
assert.equal(isEraLineNoise('↑ 歲庚寅　按庚寅為元太宗二年，此處紀年有誤'), true, '校勘记明确说纪年有误，绝不能拿来定年')
assert.equal(isEraLineNoise('本紀第一　太祖皇帝上'), true, '分卷标题行不是记事')

// 9. 本纪定年链：年号标题定锚，标题之下的记事沿用当年，相对年数与「明年／是歲」承接，改元即切换。
const eraNames = buildNameIndex(['潘美', '曹彬', '李煜', '宋琪'])
const songVolume = [
	'開寶三年',
	'正月，潘美取賀州。',
	'四年，大饑，潘美奏事。',
	'明年，曹彬圍金陵。',
	'是歲，李煜出降。',
	'太平興國元年',
	'十二月，宋琪罷知制誥。',
].join('\n')
const song = indexEraVolume(songVolume, eraNames, { eraIndex })
assert.deepEqual(song.entries.map((entry) => entry.year), [970, 971, 972, 972, 976])
assert.deepEqual(song.entries.map((entry) => entry.yearPrecision), ['exact', 'approx', 'approx', 'approx', 'exact'], '标题与明写年号才给 exact，承接出来的年只到 approx')
assert.equal(song.entries[1].yearLabel, '開寶四年', '承接出的年纪写本句的年数，不回抄上一句的年号')
assert.equal(song.state.eraName, '太平興國', '改元之后纪年链换到新朝')

// 10. 帝纪年加干支：没有年号也能立锚（元史太祖～宪宗全程如此），且裸「歲某」自己立不了锚。
const yuanNames = buildNameIndex(['木華龍'])
const yuanVolume = [
	'元年丙寅，帝即位于斡難河，木華龍掌文書。',
	'二年，獵于怯綠延。',
	'是歲實金泰和之六年也。',
	'三年，木華龍從伐金。',
	'四年，取中都，木華龍守之。',
	'五年，築城于燕。',
	'六年，大赦。',
	'七年，師圍開封府。',
	'八年癸酉，木華龍進言。',
	'九年，帝崩于龍庭。',
	'歲乙丑，木華龍復有進言。',
].join('\n')
assert.ok(timeOpenerShare(yuanVolume.split('\n')) >= 0.5, '太祖纪是编年形态，才允许跨卷承接')
const yuan = indexEraVolume(yuanVolume, yuanNames, { eraIndex, window: [1200, 1270], ownPolity: '元' })
assert.equal(yuan.anchored, true, '帝纪年的干支串（元年丙寅＋八年癸酉）足以立锚')
assert.deepEqual(yuan.entries.map((entry) => entry.year), [1206, 1208, 1209, 1213, 1205])
assert.equal(yuan.entries[4].year, 1205, '「歲乙丑」是自证，可以倒回链前只定这一句')
assert.equal(yuan.state.eraName, null, '本卷没有年号锚点')
assert.equal(yuan.state.eraStart, 1206, '他朝年号不得改写本朝的纪年起点')
const yuanNoPolity = indexEraVolume(yuanVolume, yuanNames, { eraIndex, window: [1200, 1270] })
assert.ok(!yuanNoPolity.entries.map((entry) => entry.year).includes(1208), '不设政权时泰和接管纪年，「三年」被算成 1203 并因倒退整条弃记')
const suiOnly = [
	'歲壬戌，木華龍生于漠北，國人異之。',
	'帝祖世甚微，并無紀年可考，風俗質略。',
	'歲甲子，始大會諸部于斡難河之上。',
	'少時騎射過人，長而沉毅寡言笑。',
	'既而病篤，顧謂諸子屬以後事。',
	'崩于龍庭，年六十六，葬于起輦谷。',
	'後追尊為烈祖神元皇帝，廟號太祖。',
	'先是國無文字，皆口耳相傳之事。',
].join('\n')
const suiVolume = indexEraVolume(suiOnly, yuanNames, { eraIndex, window: [1200, 1270], ownPolity: '元' })
assert.equal(suiVolume.entries.length, 0, '裸「歲某」不带年数，拿来立锚会把整卷推到另一轮上')
assert.equal(suiVolume.anchored, false)
assert.equal(resolveGanzhiYear('丙寅', 1, { window: [1200, 1270] }).year, 1206, '首个锚点只能落在书目年代窗口内')
assert.equal(resolveGanzhiYear('丙寅', 1, {}), null, '没有窗口就不猜轮次')

// 11. 列传与志：整段跳年是常态，明写年号不倒着走就接管；超出年号时数的句首年数一律弃记。
const mingNames = buildNameIndex(['于謙'])
const mingVolume = [
	'永樂十九年，于謙舉進士，授御史。',
	'正統六年，于謙疏言用兵事。',
	'十三年，虜大入，于謙部署諸軍。',
	'二十三年，塞上多警，于謙復陳便宜。',
	'景泰元年，于謙救京師。',
].join('\n')
const ming = indexEraVolume(mingVolume, mingNames, { eraIndex, window: [1350, 1650], ownPolity: '明' })
assert.deepEqual(ming.entries.map((entry) => entry.year), [1421, 1441, 1448, 1450], '正統十三年是 1448，不是被土木之變推走的 1415')
assert.equal(ming.entries[2].yearPrecision, 'approx', '相对年数只给 approx')
assert.equal(ming.state.eraName, '景泰', '不倒着走的年号接管纪年链')
const flashback = indexEraVolume(
	['景泰元年，于謙救京師。', '永樂十一年，于謙受知于行在。', '三年，于謙復陳邊事。'].join('\n'),
	mingNames,
	{ eraIndex, window: [1350, 1650], ownPolity: '明' },
)
assert.deepEqual(flashback.entries.map((entry) => entry.year), [1450, 1413, 1452], '倒着走的追述只定自己那一年，链子仍从景泰元年后往下走')
assert.equal(flashback.state.eraName, '景泰', '追述不能把链子带回永樂')

// 12. 跨卷承接：只有编年形态的卷沿用上一卷纪年；志/传的「三十一年」绝不接手前卷的年号链。
const shaoxingState = { eraName: '紹興', eraStart: 1131, eraEnd: 1162, year: 1160, label: '紹興三十年', labelPrecision: 'exact' }
const shaoxingNames = buildNameIndex(['張浚', '吳玠', '趙乾昱'])
const chronicleVolume = [
	'正月，張浚宣撫川陝。',
	'二月，吳玠敗金于仙人關。',
	'是歲，四川大亂，趙乾昱死之。',
	'明年，張浚復出師。',
	'三十一年，張浚罷。',
	'三月，吳玠卒于軍。',
	'九月，趙乾昱請降，不許。',
	'夏，大饑，民多流殍。',
].join('\n')
const inherited = indexEraVolume(chronicleVolume, shaoxingNames, { eraIndex, state: shaoxingState, window: [1120, 1210] })
assert.deepEqual(inherited.entries.map((entry) => entry.year), [1160, 1160, 1160, 1161, 1161, 1161, 1161])
assert.equal(inherited.entries[0].yearPrecision, 'exact', '承接的是上一卷核验过的年号')
assert.equal(inherited.entries[4].yearPrecision, 'approx', '卷内靠年数算出来的年降为 approx')
assert.deepEqual(inherited.entries[5].deaths.map((death) => death.name), ['吳玠'], '卒年锚点仍要标出来')
assert.equal(inherited.state.year, 1161, '卷末纪年带给下一卷')
const proseVolume = [
	'張浚字德遠，漢州綿竹人，徽宗時登進士第。',
	'浚好談兵，初見李綱于京師，名動一時。',
	'及川陝用兵，詔以張浚宣撫處置使。',
	'吳玠守和尚原，金人不得入，蜀以無虞。',
	'是歲，四川大亂，趙乾昱死之。',
	'浚每臨事，猶豫不決如此，識者恨之。',
	'三十一年，張浚罷官，居于連州。',
	'晚年復召，浚力陳恢復之計，帝嘉納焉。',
].join('\n')
assert.ok(timeOpenerShare(proseVolume.split('\n')) < 0.5, '列传形态的时间起句占少数')
const noInherit = indexEraVolume(proseVolume, shaoxingNames, { eraIndex, state: shaoxingState, window: [1120, 1210] })
assert.equal(noInherit.entries.length, 0, '志/传不承接前卷纪年，「三十一年」「是歲」只能是追述')

// 13. 只读抽查：记事能在对应卷文本里定位，否则写事件时证据校验必然失败。
const dataDir = process.env.HISTORY_DATA_DIR?.trim()
if (dataDir && existsSync(path.join(dataDir, 'workspace.sqlite'))) {
	const database = new Database(path.join(dataDir, 'workspace.sqlite'), { readonly: true })
	const state = database.prepare("SELECT rows FROM corpus_state WHERE kind = 'years'").get()
	assert.ok(state && state.rows > 0, 'corpus_state(kind=years) 为空，请先执行 npm run corpus:years')
	const orphan = database
		.prepare(
			`SELECT COUNT(*) AS count FROM corpus_entry e
			 WHERE NOT EXISTS (SELECT 1 FROM corpus_volume v WHERE v.book_id = e.book_id AND v.volume_name = e.volume_name AND instr(v.text, e.text) > 0)`,
		)
		.get().count
	assert.equal(orphan, 0, '存在回不到卷原文的记事')
	assert.equal(database.prepare('SELECT MIN(year_astronomical) AS year FROM corpus_entry').get().year, -402, '资治通鉴始于公元前 403 年')
	const profiles = database.prepare('SELECT COUNT(*) AS count FROM corpus_person_profile').get().count
	const wide = database.prepare('SELECT COUNT(*) AS count FROM corpus_person_profile WHERE last_year - first_year > 60').get().count
	assert.ok(wide * 10 < profiles, `活动区间超过 60 年的档案占比过高（${wide}/${profiles}），多半没修剪追述`)
	database.close()
	console.log('已抽查隔离目录语料：记事可回到原文、年纪区间已修剪。')
} else {
	console.log('未设置 HISTORY_DATA_DIR，跳过语料抽查（只跑解析单测）。')
}

console.log('PASS: 年纪标题解析、干支软校验、死亡标记、活动区间修剪、人物年份档案、年号定年链与原文可回溯性。')
