// 年号→公元对照表：整理表（data/catalog/reign-eras-seed.json，901—1644）＋《资治通鉴》年纪标题派生的前 403—959 部分。
// 本模块只做纯数据运算，不碰数据库；通鉴派生由 scripts/build-reign-eras.mjs 读库后调用，合并结果写入 data/catalog/reign-eras.json。
// 起讫一律用天文纪年（公元前为负、无零年），与 corpus-books.mjs、project_scope 一致。
// 卷内定年状态机 indexEraVolume 也放在这里：它要反过来用 corpus-years.mjs 的句读与人名工具，单向依赖才不成环。
import { parseChineseYear, ganzhiOf, splitPeriod, isEntryNoise, annotateLine, clipText } from './corpus-years.mjs'

const NUMERALS = '〇○零一二三四五六七八九十百'
const ERA_NAME_CHARS = new RegExp(`[${NUMERALS}]`)

// 句读、空白、行首与国号/帝号之后才认作纪年，避免「知紹興府事」「大定州」这类地名被读成年号。
const STEMS_GB = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥'
const DATE_CONTEXT = /[。；！？，、：\s「」『』（）〔〕〈〉《》【】]|^/
const DYNASTY_PREFIX = '唐虞夏商周秦漢晋隋唐宋遼金元明'
const EMPEROR_PREFIX = '帝皇'
// 年数既能写「五年」也能写「十一年」「二十有六年」，所以年号之后要吃的是一串数字，不是一个字符。
const YEAR_NUMBER = `(?:[${NUMERALS}])+|元`
const YEAR_AFTER_NAME = new RegExp(`^(${YEAR_NUMBER})年`)

export function buildEraIndex(eras) {
	const index = new Map()
	for (const era of eras) {
		if (!era || !era.name || era.name.length < 2 || ERA_NAME_CHARS.test(era.name)) continue
		for (const name of [era.name, ...(era.alias ? [era.alias] : [])]) {
			if (name.length < 2 || ERA_NAME_CHARS.test(name)) continue
			const key = name[0]
			const list = index.get(key) ?? []
			if (!list.some((item) => item.name === name && item.start === era.start)) {
				list.push({
					name,
					start: era.start,
					end: era.end ?? null,
					polity: era.polity ?? '',
					ruler: era.ruler ?? '',
					verified: era.verified ?? 0,
					source: era.source ?? 'curated',
				})
			}
			index.set(key, list)
		}
	}
	for (const list of index.values()) list.sort((a, b) => b.name.length - a.name.length || a.start - b.start)
	return index
}

export function eraOccurrences(index, name) {
	const seen = new Map()
	for (const list of index.values()) {
		for (const era of list) if (era.name === name) seen.set(era.start, era)
	}
	return [...seen.values()].sort((a, b) => a.start - b.start)
}

// 同一年号可能属于两个政权（至元＝元世祖 1265 与元惠宗 1335，天順＝元 1328 与明 1457）：
// 取与上下文年份最近的一次，落在该年号区间内者优先；距离相同则标 ambiguous，由调用方降级精度。
export function resolveEraYear(index, name, number, { contextYear = null, window = [null, null] } = {}) {
	if (!Number.isInteger(number) || number < 1 || number > 60) return null
	const [from, to] = window
	const scored = []
	for (const era of eraOccurrences(index, name)) {
		const year = era.start + number - 1
		if (era.end !== null && year > era.end + 1) continue // 超出该年号时长，只能是别处同名或解析错位
		if (from !== null && year < from) continue
		if (to !== null && year > to) continue
		const distance = contextYear === null ? 0 : Math.abs(year - contextYear)
		const inside = contextYear !== null && era.end !== null && contextYear >= era.start && contextYear <= era.end ? -1000 : 0
		scored.push({ era, year, score: distance + inside })
	}
	if (!scored.length) return null
	scored.sort((a, b) => a.score - b.score || a.year - b.year)
	return { year: scored[0].year, era: scored[0].era, candidates: scored.length, ambiguous: scored.length > 1 && scored[0].score === scored[1].score }
}

// 找出一个句读段里的「年号＋N年」，供定年与干支校验共用。元年按一年计；「泰和之六年」的「之」允许。
// 「N年」之后紧跟「代／號」的不算纪年（「三十代」「至元代」这类），「帝」与「皇」允许作前缀（「帝建隆元年」）。
const AFTER_YEAR_NOISE = '代號'

export function findEraRefs(text, index, { contextYear = null, window = [null, null] } = {}) {
	const found = []
	for (let i = 0; i < text.length; i += 1) {
		const list = index.get(text[i])
		if (!list) continue
		for (const era of list) {
			if (!text.startsWith(era.name, i)) continue
			const before = i === 0 ? '' : text[i - 1]
			if (!(before === '' || DYNASTY_PREFIX.includes(before) || EMPEROR_PREFIX.includes(before) || DATE_CONTEXT.test(before))) continue
			let rest = text.slice(i + era.name.length)
			if (rest.startsWith('之')) rest = rest.slice(1)
			const match = YEAR_AFTER_NAME.exec(rest)
			if (!match) continue
			if (AFTER_YEAR_NOISE.includes(rest[match[0].length] ?? '')) continue
			const number = match[1] === '元' ? 1 : parseChineseYear(match[1])
			if (number === null) continue
			const resolved = resolveEraYear(index, era.name, number, { contextYear, window })
			if (!resolved) continue
			found.push({ name: era.name, number, at: i, ...resolved })
			i += era.name.length + match[0].length - 1
			break
		}
	}
	return found
}

// 年号名用懒惰量词、年数用最多三位：这样「紹興二十九年」切成 紹興｜二十九，而不是 紹興二十｜九。
const HEADING = new RegExp(`^([\u4e00-\u9fff]{2,5}?)([${NUMERALS}]{1,3}|元)年$`)

// 年纪标题行：「開寶五年」「至正四年」「天復元年」；「顯德年間」这类只给年号的范围标题也认，年数留给正文。
export function parseEraHeading(line) {
	const text = line.trim()
	if (!text || text.length > 12 || /[。；！？，、：]/.test(text)) return null
	const range = /^([\u4e00-\u9fff]{2,5})年間$/.exec(text)
	if (range) return { name: range[1], number: null, kind: 'range' }
	const match = HEADING.exec(text)
	if (!match) return null
	const number = match[2] === '元' ? 1 : parseChineseYear(match[2])
	if (number === null || number < 1 || number > 60) return null
	return { name: match[1], number, kind: 'year' }
}

const LABEL_HEAD = new RegExp(`([\u4e00-\u9fff]+?)([${NUMERALS}]{1,3}|元)年\\s*[（〈(]`)
const TITLE_BLOCK = /[帝王后主公侯祖宗陵祚]/
const LEADING_SCROLL = /^[上中下前後之凡紀卷]+/

// 通鉴年纪标题形如「太祖聖神恭肅文武孝皇帝下顯德三年（丙辰，公元九五六年）」：
// 帝号块以 帝王后祖宗 等字收尾，其后再剥掉「上／中／下／之」这类卷次字，剩下的就是年号本身。
// 「威烈王二十三年」这类王号纪年在切分后什么都不剩，因此天然不会混进年号表。
export function eraFromLabelHead(head) {
	const matched = head.match(new RegExp(`.*${TITLE_BLOCK.source}`))
	if (!matched) return null
	const rest = head.slice(matched[0].length).replace(LEADING_SCROLL, '')
	if (rest.length < 2 || rest.length > 5 || ERA_NAME_CHARS.test(rest)) return null
	return rest
}

// 从标题行派生年号：起年＝标题公元年－年数＋1，末年取该年号在通鉴里出现过的最大年数。
// 只出现一次的年号必须来自「元年」标题（一年改元的年号，如應順、乾興），否则视为解析错位丢弃。
export function deriveErasFromLabels(rows) {
	const observed = new Map() // name -> { starts: Map(start -> count), maxNumber }
	const dropped = []
	for (const row of rows) {
		const label = (row.label ?? '').trim()
		if (!label || !Number.isInteger(row.year)) continue
		const match = LABEL_HEAD.exec(label)
		if (!match) continue
		const number = match[2] === '元' ? 1 : parseChineseYear(match[2])
		if (number === null || number < 1 || number > 60) continue
		const name = eraFromLabelHead(match[1])
		if (!name) {
			dropped.push({ name: match[1].slice(-4), start: row.year - number + 1, reason: 'no-era-token' })
			continue
		}
		const start = row.year - number + 1
		const bucket = observed.get(name) ?? { starts: new Map(), maxNumber: 0 }
		bucket.starts.set(start, (bucket.starts.get(start) ?? 0) + 1)
		bucket.maxNumber = Math.max(bucket.maxNumber, number)
		observed.set(name, bucket)
	}
	const derived = []
	for (const [name, bucket] of observed) {
		const starts = [...bucket.starts.entries()].sort((a, b) => b[1] - a[1])
		if (starts.length !== 1) {
			dropped.push({ name, starts: starts.map(([start]) => start).slice(0, 4), reason: 'multiple-starts' })
			continue
		}
		const [start, count] = starts[0]
		if (count < 2 && bucket.maxNumber > 1) {
			dropped.push({ name, start, reason: 'single-non-first-year' })
			continue
		}
		derived.push({ name, start, end: start + bucket.maxNumber - 1, observations: count })
	}
	return { derived, dropped }
}

// 辽史、金史的分卷标题把庙号和年号连写（「聖宗統和元年」「衛紹王大安三年」），
// HEADING 只能整段取成 2–5 字，于是认出的是「聖宗統和」。这类标题回退用通鉴帝号块的切分规则再认一次。
export function resolveHeading(eraIndex, heading, { contextYear = null, window = [null, null] } = {}) {
	const names = [heading.name]
	const stripped = eraFromLabelHead(heading.name)
	if (stripped && stripped !== heading.name) names.push(stripped)
	for (const name of names) {
		const found = resolveEraYear(eraIndex, name, heading.number ?? 1, { contextYear, window })
		if (found) return { ...found, name }
	}
	return null
}

// 派生表只在 959 年以前生效。同一年号被两个政权复用是常事（太康＝晋武帝 280 与辽道宗 1075，
// 景福＝唐昭宗 892 与辽兴宗 1032），因此「同名」不算冲突，起年相差一年以内才是同一个年号。
// 末年只认反向不符：通鉴里出现过年号第 N 年、表内却写不到那一年，说明表内起讫太短；
// 派生末年比表内早是正常的——通鉴止于 959，且改元之年通鉴直接写新年号，旧年号在通鉴里必然截尾。
export function mergeEras({ curated, derived, derivedCutoff = 959 }) {
	const conflicts = []
	const merged = curated.map((era) => ({ ...era, source: era.source ?? 'curated', verified: era.verified ?? 0 }))
	for (const item of derived) {
		if (item.start > derivedCutoff) continue
		const existing = merged.find((era) => era.name === item.name && Math.abs(era.start - item.start) <= 1)
		if (existing) {
			if (item.end && existing.end && item.end > existing.end) {
				conflicts.push({ name: item.name, kind: 'end', curated: existing.end, derived: item.end, start: existing.start })
			} else if (existing.source === 'curated') existing.verified = existing.verified === 0 ? 'tongjian' : existing.verified
			continue
		}
		merged.push({ name: item.name, polity: '通鉴派生', ruler: '', start: item.start, end: item.end ?? null, source: 'tongjian', verified: 'tongjian' })
	}
	merged.sort((a, b) => a.start - b.start || (a.name < b.name ? -1 : 1))
	return { merged, conflicts }
}

// 干支自证：本纪里「歲辛酉」「明年歲甲子」这类自述，与推算年份的干支必须一致。
export function ganzhiCheck(year, stated) {
	if (!Number.isInteger(year) || !stated || [...stated].length !== 2) return null
	return ganzhiOf(year) === stated
}

// 卷导航行、卷题与「本紀／列傳」分卷标题行不是记事；校勘记（「↑ 歲庚寅　按庚寅為元太宗二年，此處紀年有誤」）
// 更不是记事——它明确说这里的纪年有误，绝不能拿来定年。
export function isEraLineNoise(line) {
	const text = line.trim()
	if (!text) return true
	if (/^[◄►↑]/.test(text)) return true
	if (/^第?[〇○零一二三四五六七八九十百]{1,8}[卷軸]$/.test(text)) return true
	if (/^[〇○零一二三四五六七八九十百]{1,8}卷$/.test(text)) return true
	if (/[本列志表]紀?第[〇○零一二三四五六七八九十百]+/.test(text) && text.length <= 24) return true
	if (/^[^\s，。；]{2,10}卷[〇○零一二三四五六七八九十百]+$/.test(text)) return true
	return isEntryNoise(text)
}

// 卷内形态：编年体的句子几乎都以「春正月／二年夏四月／是歲／明年」起头，志与传的段落不会。
// 形态只决定一件事——本卷能不能沿用上一卷的纪年；能不能续写「二年／明年」则看本卷自己立没立过年号锚点。
const DAY_OPEN = new RegExp(`^[${STEMS_GB}][，、；]`)
const MONTH_OPEN = /^(?:春|夏|秋|冬)，|^(?:正|閏|[〇○零一二三四五六七八九十百]+)月/
const TIME_OPENER = new RegExp(`^(?:${YEAR_NUMBER})年|^(?:春|夏|秋|冬)，|^(?:正|閏|[${NUMERALS}]+)月|^是歲|^本年|^是年|^明年`)

export function timeOpenerShare(lines) {
	let content = 0
	let timed = 0
	for (const line of lines) {
		const text = line.trim()
		if (!text || isEraLineNoise(text)) continue
		content += 1
		if (TIME_OPENER.test(text)) timed += 1
		if (content >= 60) break
	}
	// 只有一两行的卷（导航、卷题）不足以判形态。
	return content >= 8 ? timed / content : 0
}

// 帝纪年不带年号也能定年：「元年丙寅」的干支把 60 年一轮里的位置定死，减去年数就是该帝纪年起年。
// 裸「歲某」（「歲壬戌」）没有年数，只能给已有的链补一句——它自己立不了锚，否则卷首的建国前追述会被
// 推到同轮之外的另一年上。元史太祖～宪宗 1206—1259 全程只用帝纪年加干支，没有它这一段就是空的。
const STEMS = '甲乙丙丁戊己庚辛壬癸'
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'
const GANZHI_AFTER_YEAR = new RegExp(`^(${YEAR_NUMBER})年([${STEMS}][${BRANCHES}])`)
const SUI_YEAR = new RegExp(`^歲(?:在)?([${STEMS}][${BRANCHES}])`)

export function resolveGanzhiYear(ganzhi, number, { contextYear = null, window = [null, null] } = {}) {
	const [from, to] = window
	if (from === null || to === null) return null
	const start = (year) => (number !== null ? year - number + 1 : year)
	// 卷内第一个锚点只能落在书目声明的年代窗口内（「歲壬子」绝不能随意安到窗口外的一轮上）；
	// 窗口宽度超过一轮时同名干支可能有多解，取最早的一个。
	if (contextYear === null) {
		for (let year = from; year <= to; year += 1) if (ganzhiOf(year) === ganzhi) return { year, start: start(year) }
		return null
	}
	// 有链可接时才放宽一轮（卷首追述常倒回几十年）。
	const expected = contextYear + 1
	const lower = from - 61
	const upper = to + 61
	let best = null
	for (let offset = -60; offset <= 60; offset += 1) {
		const year = expected + offset
		if (year < lower || year > upper) continue
		if (ganzhiOf(year) !== ganzhi) continue
		if (Math.abs(offset) > 30) continue // 半轮之外宁可不认：那多半是另一轮的同号
		if (best === null || Math.abs(year - expected) < Math.abs(best - expected)) best = year
	}
	if (best === null) return null
	return { year: best, start: start(best) }
}

// 正史本纪／编年书没有「公元」注记，标题只给「開寶五年」「顯德年間」，正文再靠「五年春正月」「明年秋七月」承接。
// 因此定年顺序是：行内明写年号 ＞ 独立年号标题 ＞ 帝纪年加干支（「元年丙寅」，元史太祖～宪宗） ＞ 相对年数承接当前年号
// ＞ 「歲某／明年／是歲」承接上一锚点 ＞ 沿用当前纪年。
// state 跨卷传递（{ eraName, eraStart, year, label }），因为本纪一卷常接着一卷把同一纪年写完；
// 但只有形态像编年的卷才允许承接，否则志/传里「三年，……」这类追述会被安上前一卷的年份。
export function indexEraVolume(text, nameIndex, { eraIndex, state, window = [null, null], ownPolity = null, minChronicleShare = 0.5, minGanzhiShare = 0.2 } = {}) {
	const lines = text.split('\n')
	const share = timeOpenerShare(lines)
	const chronicle = share >= minChronicleShare
	const inherit = chronicle && (state?.eraStart ?? null) !== null
	const next = {
		eraName: inherit ? state.eraName : null,
		eraStart: inherit ? state.eraStart : null,
		eraEnd: inherit ? (state.eraEnd ?? null) : null,
		year: inherit ? state.year : null,
		label: inherit ? state.label : '',
		labelPrecision: inherit ? (state.labelPrecision ?? 'approx') : 'approx',
	}
	// 立锚之前不给相对年数定年：本卷第一个明写年号（或承接的上一卷纪年）才算锚。
	let anchored = inherit
	// 卷内第一个线索由谁定锚，决定整卷落在哪一轮。帝纪年后面的干支（「元年丙寅」）自己把轮次钉死，
	// 比句中夹着的追述可靠——元史太祖纪卷首是「也速該崩，至元三年十月，追諡烈祖神元皇帝」，
	// 那是六十多年后的一条追记，先认它整卷就跟着滑到至元上了。
	if (!inherit && share >= minGanzhiShare) {
		const openers = []
		for (const raw of lines) {
			const text = raw.trim()
			if (!text || isEraLineNoise(text)) continue
			const gz = GANZHI_AFTER_YEAR.exec(splitPeriod(text).body)
			if (!gz) continue
			const number = gz[1] === '元' ? 1 : parseChineseYear(gz[1])
			if (number === null) continue
			openers.push({ gz: gz[2], number, label: `${gz[1]}年${gz[2]}` })
		}
		// 至少要出现两次：一次可能是巧合（「三年丙午」之类日干支粘连），成串才是帝纪年。
		if (openers.length >= 2) {
			const resolved = resolveGanzhiYear(openers[0].gz, openers[0].number, { window })
			if (resolved) {
				anchored = true
				next.eraStart = resolved.start
				next.year = resolved.year
				next.label = openers[0].label
			}
		}
	}
	const entries = []
	let anchors = 0
	let eraRefs = 0
	let resolvedHeading = 0
	for (let i = 0; i < lines.length; i += 1) {
		const raw = lines[i].trim()
		if (!raw) continue
		const heading = parseEraHeading(raw)
		if (heading) {
			anchors += 1
			const found = resolveHeading(eraIndex, heading, { contextYear: next.year, window })
			if (found) {
				resolvedHeading += 1
				anchored = true
				next.eraName = found.name
				next.eraStart = found.era.start
				next.eraEnd = found.era.end ?? null
				next.year = found.year
				next.label = raw
				// 表内起讫未经核验（verified=0）时只给 approx：年号起年本身还可能差一年，不能标成定年无误。
				next.labelPrecision = heading.kind === 'year' && !found.ambiguous && found.era.verified ? 'exact' : 'approx'
			}
			continue
		}
		if (isEraLineNoise(raw)) continue
		const { period, body } = splitPeriod(raw)
		let year = next.year
		let label = next.label
		let precision = next.labelPrecision ?? 'approx'
		let advance = true
		const ref = findEraRefs(body, eraIndex, { contextYear: next.year, window })[0]
		if (ref) {
			eraRefs += 1
			year = ref.year
			label = ref.name + ref.number + '年'
			precision = ref.ambiguous || !ref.era.verified ? 'approx' : 'exact'
			// 元史太祖纪「是歲實金泰和之六年也」是给下一句做注，不是改元：他朝年号只定这一行的年，
			// 不能接管纪年链，否则后面的「五年春正月」会被算成泰和五年。
			// 同朝的追述也一样：遼史太祖纪末「統和二十六年，進諡…」把链子带到八十年后，
			// 因此编年卷里只在年数接得上（相差三年内，改元总在两三年内）或尚无锚点时才接管。
			// 志/传不同：叙事本来就整段跳年（于謙传「永樂十九年進士」之后接「正統六年疏言」），
			// 明写的年号就是叙事当前的时间，只要不倒着走就接管；倒着走的那句只定自己的年。
			const near =
				next.year === null || (chronicle ? Math.abs(ref.year - next.year) <= 3 : ref.year >= next.year - 3)
			if ((!ownPolity || ref.era.polity === ownPolity) && near) {
				anchored = true
				advance = true
				next.eraName = ref.name
				next.eraStart = ref.era.start
				next.eraEnd = ref.era.end ?? null
				next.label = label
				next.labelPrecision = precision
			}
		} else if (!anchored) {
			// 没有年号锚点时，帝纪年加干支是唯一的绝对线索（元史太祖～宪宗全程不用年号）。
			// 本纪卷首常有大段述先世的散文，时间起句占比只有三到五成，故干支模式门槛低于跨卷承接门槛；
			// 志/传里的追述靠首个锚点必须落在书目年代窗口内这一条兜住。
			if (share < minGanzhiShare) continue
			// 裸「歲某」只能给已有的链续一年，不能立锚：它不带年数，公元年属哪一轮全凭上下文，
			// 元史太祖纪卷首的「歲壬戌」（1202，尚未建号）若拿来立锚，整卷就被推到六十一年后的同干支年上。
			const gz = GANZHI_AFTER_YEAR.exec(body)
			if (!gz) continue
			const number = gz[1] === '元' ? 1 : parseChineseYear(gz[1])
			if (number === null) continue
			const resolved = resolveGanzhiYear(gz[2], number, { contextYear: next.year, window })
			if (!resolved) continue
			year = resolved.year
			label = `${gz[1]}年${gz[2]}`
			precision = 'approx'
			anchored = true
			next.eraName = null
			next.eraStart = resolved.start
			next.eraEnd = null
			advance = true
		} else {
			const relative = new RegExp(`^(${YEAR_NUMBER})年`).exec(body)
			const sui = relative ? null : SUI_YEAR.exec(body)
			if (relative) {
				const number = relative[1] === '元' ? 1 : parseChineseYear(relative[1])
				let candidate = number === null ? null : next.eraStart + number - 1
				// 「七年乙未春」的干支把年钉死：与链上算出来的不符，说明换了帝纪（新君改元）或链本身不可信，
				// 以干支加年数重立锚。元史太宗纪接太祖纪、宪宗纪接太宗纪，都是这样换的。
				const gz = GANZHI_AFTER_YEAR.exec(body)
				if (candidate !== null && gz && ganzhiOf(candidate) !== gz[2]) {
					const fixed = resolveGanzhiYear(gz[2], number, { contextYear: next.year, window })
					if (!fixed) continue
					next.eraName = null
					next.eraStart = fixed.start
					next.eraEnd = null
					candidate = fixed.year
				}
				// 明史将帅传常见「萬曆十年…。二十三年，塞上多警」：句首年数未必接着上一个年号，
				// 超出该年号时数的只能另有所指，宁可不记，也不能安到崇禎二十三年头上。
				// 同理，算出来比叙事当前年份还早的也是另有所指——纪年链只朝前走。
				const span = next.eraEnd === null ? true : candidate !== null && candidate <= next.eraEnd + 1
				const forward = next.year === null || candidate === null || candidate >= next.year
				if (candidate !== null && candidate >= next.eraStart && span && forward) {
					// 承接出来的年只到链的可信度，一律按 approx 记；label 写本句原文的年数，不回抄上一句的年号。
					year = candidate
					label = next.eraName ? `${next.eraName}${relative[1]}年` : `${relative[1]}年`
					precision = 'approx'
				} else continue
			} else if (sui) {
				// 「歲戊申，定宗崩」是同年自证：干支把轮次定死，可以倒回链前（追述），但只定这一句。
				const resolved = resolveGanzhiYear(sui[1], null, { contextYear: next.year, window })
				if (!resolved) continue
				year = resolved.year
				label = `歲${sui[1]}`
				precision = 'approx'
				advance = true
			} else if (/^明年/.test(body) && year !== null) {
				year += 1
				precision = 'approx'
			} else if (/^是歲|^本年|^是年/.test(body)) {
				precision = 'approx'
			} else if (!DAY_OPEN.test(raw) && !MONTH_OPEN.test(raw)) {
				// 承接同年要靠句首的季节/月份/干支日（「夏四月……」「壬子，……」）；散文段落里冒出一句「紹興二年」之后，
				// 后头的追述不能一概算成紹興二年，因此没有时间起句就不定年。
				continue
			}
		}
		if (year === null) continue
		if (advance) {
			next.year = year
			next.label = label
			next.labelPrecision = precision
		}
		const annotated = annotateLine(body, nameIndex)
		if (!annotated) continue
		entries.push({
			line: i,
			year,
			yearLabel: label,
			yearPrecision: precision,
			period,
			text: clipText(body),
			names: annotated.names,
			deaths: annotated.deaths,
		})
	}
	return { entries, anchors, resolvedHeading, eraRefs, share, anchored, usable: anchored && entries.length > 0, state: next }
}
