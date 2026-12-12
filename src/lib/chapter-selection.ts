export type ChapterSelection = {
	start: number
	end: number
	original: string
	inputHash: string
	updatedAt: string
}

export const rewriteSelectionLimit = 6000
export const rewriteInstructionLimit = 2000

// Textareas normalize CRLF and lone CR to LF. The write API uses offsets in the original saved string.
export function savedSelectionOffsets(saved: string, start: number, end: number) {
	let savedStart = start
	let savedEnd = end
	let removed = 0
	for (const newline of saved.matchAll(/\r\n/g)) {
		const displayIndex = newline.index - removed++
		if (displayIndex < start) savedStart++
		if (displayIndex < end) savedEnd++
	}
	return { start: savedStart, end: savedEnd }
}
