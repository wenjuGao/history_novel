// 年号分段：从年纪标题里取出年号，供事件密度带与记事列表按年号切段。
// 两种标题：通鉴的「高祖武皇帝四天監十七年（戊戌，公元五一八年）」，和断代史直接记年的「乾德二年／至元3年」。
// 通鉴帝号块之后的「四」是本纪的分卷标记，不是年号的一部分，
// 留着它会把同一个天監切成 一天監／二天監／三天監 四段，也会让 reign-eras.json 的派生表丢掉整段梁朝年号。
const NUMERAL = '[〇零一二三四五六七八九十百千0-9]{1,4}'
const HEAD = new RegExp(`([\\u4e00-\\u9fff]+?)(?:${NUMERAL}|元)年\\s*(?:[（〈(].*)?$`)
// 「十年」「3年」这种只记年次、不写年号的标题（元史常见），年份本身仍属于上一段年号。
const NUMBERED_ONLY = new RegExp(`^(?:${NUMERAL}|元)年\\s*(?:[（〈(].*)?$`)
const TITLE_BLOCK = /[帝王后主公侯祖宗陵祚]/
const LEADING_SCROLL = /^[上中下前後之凡紀卷]+/
const LEADING_NUMERAL = /^[一二三四五六七八九十百千]+/

export const UNKNOWN_ERA = '年号待补'

function asEra(value) {
	return value.length >= 2 && value.length <= 5 ? value : null
}

// 前缀标记只有在切完仍是一个像年号的长度时才切，否则「中興」「五鳳」会被误伤。
function trimMarker(value, pattern) {
	const stripped = value.replace(pattern, '')
	return asEra(stripped) === null ? value : stripped
}

/**
 * 一个连续的纪年段：年号，或在位纪年的帝号；from／to 为天文纪年，闭区间。
 * @typedef {{ era: string, from: number, to: number }} EraSegment
 */

/** 标题里的分段名：优先年号；没有年号时（先秦、西汉前期）用标题里的帝号本身，认不出来返回 null。
 * @param {string | null | undefined} label
 * @returns {string | null} */
export function eraFromLabel(label) {
	return parseLabel(label).era
}

function parseLabel(label) {
	const text = (label ?? '').trim()
	const numbered = NUMBERED_ONLY.test(text)
	if (!text) return { era: null, numbered }
	const match = HEAD.exec(text)
	if (!match) return { era: null, numbered }
	const head = match[1]
	// 帝号块以 帝王后主公侯祖宗陵祚 收尾，取最后一个这样的字切掉，剩下的才是卷次标记＋年号。
	let last = -1
	for (let index = 0; index < head.length; index++) if (TITLE_BLOCK.test(head[index])) last = index
	const afterTitle = last >= 0 ? head.slice(last + 1) : head
	// 通鉴的王莽本纪作「莽上／莽中／莽下」，卷次夹在纪名尾巴和年号之间，切掉才剩下「居攝」「地皇」。
	const glued = last >= 0 ? afterTitle.replace(/^[\u4e00-\u9fff][上中下](?=.{2,4}$)/, '') : afterTitle
	// 「四天監」去掉卷次「四」；「五鳳」去掉「五」只剩一个字，说明那不是卷次；「中興」的「中」也不是，同理保留。
	const scrolled = trimMarker(glued, LEADING_SCROLL)
	const era = asEra(trimMarker(scrolled, LEADING_NUMERAL))
	// 「赧王二十七年」「高皇帝二年」这类在位纪年没有年号，帝号就是这段的分段名；本纪的上中下分卷不算名字。
	return { era: era ?? (TITLE_BLOCK.test(head) ? asEra(head.replace(/[上中下前後之]$/, '')) : null), numbered }
}

/**
 * 按年份切成连续年号段：[{ era, from, to }]，年份天文纪年。
 * 该年没有任何记事时沿用上一段的年号（年号不会因为语料缺条而中断）；
 * 标题只记年次（「至元三十一年」之后的「三年」）也沿用上一段；标题认不出、又没有上一段时单独成段标「年号待补」。
 * @param {Array<{ year: number, label: string | null }>} labels
 * @param {number} from 起始天文纪年
 * @param {number} to 结束天文纪年
 * @returns {EraSegment[]}
 */
export function eraSegments(labels, from, to) {
	/** @type {Map<number, { era: string | null, numbered: boolean }>} */
	const byYear = new Map()
	for (const row of labels) {
		if (!Number.isInteger(row.year) || byYear.has(row.year)) continue
		byYear.set(row.year, parseLabel(row.label))
	}
	/** @type {EraSegment[]} */
	const segments = []
	/** @type {string | null} */
	let era = null
	for (let year = from; year <= to; year++) {
		const parsed = byYear.get(year)
		let current = era
		if (parsed?.era) current = parsed.era
		else if (parsed && !parsed.numbered) current = UNKNOWN_ERA
		if (!current) continue
		const last = segments[segments.length - 1]
		if (last && last.era === current) last.to = year
		else segments.push({ era: current, from: year, to: year })
		era = current
	}
	return segments
}

/** 某一年落在哪个年号段里，供列表分组与密度带提示复用。
 * @param {EraSegment[]} segments
 * @param {number} year
 * @returns {EraSegment | null} */
export function eraOfYear(segments, year) {
	return segments.find((segment) => year >= segment.from && year <= segment.to) ?? null
}
