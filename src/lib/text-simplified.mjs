// 显示层繁简转换：史料原文、人名与品性命中词按抓取时的繁体字形入库（证据要能逐字回原文比对），
// 只有在给界面看的时候转成简体。库里存什么字形始终不变，转换也不进证据校验路径。
import { Converter } from 'opencc-js'

const converter = Converter({ from: 'tw', to: 'cn' })

export function toSimplified(value) {
	const text = value == null ? '' : String(value)
	return text ? converter(text) : ''
}
