// 在宽屏 /corpus 页面开发者工具控制台粘贴运行；第一部书须有多卷和足够长的首卷正文。
window.corpusReaderTest = (async () => {
	const check = (condition, message) => {
		if (!condition) throw new Error(message)
	}
	const waitFor = async (find) => {
		for (let i = 0; i < 100; i += 1) {
			const value = find()
			if (value) return value
			await new Promise((resolve) => setTimeout(resolve, 50))
		}
		throw new Error('等待读者界面超时')
	}
	const book = await waitFor(() => document.querySelector('[aria-label="史料书目"] button'))
	book.click()
	const directoryTab = await waitFor(() => [...document.querySelectorAll('[role=tab]')].find((item) => item.textContent?.trim() === '目录'))
	check(Boolean([...document.querySelectorAll('[role=tab]')].find((item) => item.textContent?.trim() === '正文')), '缺少正文页')
	const first = await waitFor(() => document.querySelector('[aria-label="史料目录"] button'))
	const firstName = first.querySelector('span:last-child')?.textContent
	first.click()
	const toc = await waitFor(() => document.querySelector('button[aria-label="卷目录"]'))
	toc.click()
	const navigation = await waitFor(() => document.querySelector('nav[aria-label="史料卷目录"]'))
	const original = () => document.querySelector('[aria-label="史料原文"]')
	let reading = await waitFor(original)
	const volumeHeading = () => original()?.parentElement?.previousElementSibling?.querySelector('h2')?.textContent
	await waitFor(() => volumeHeading() === firstName)
	check(navigation.scrollHeight > navigation.clientHeight, '卷目录未独立溢出')
	check(reading.scrollHeight > reading.clientHeight, '正文未独立溢出')
	reading.scrollTop = 500
	const textScroll = reading.scrollTop
	navigation.scrollTop = 400
	check(navigation.scrollTop > 0 && reading.scrollTop === textScroll, '滚动目录影响了正文')
	const directoryScroll = navigation.scrollTop
	reading.scrollTop = 700
	check(navigation.scrollTop === directoryScroll, '滚动正文影响了目录')
	const second = navigation.querySelectorAll('button')[1]
	check(second, '缺少第二卷')
	const secondName = second.querySelector('span:last-child')?.textContent
	second.click()
	await waitFor(() => volumeHeading() === secondName)
	reading = original()
	await waitFor(() => !document.querySelector('nav[aria-label="史料卷目录"]'))
	check(reading.scrollTop === 0, '切换卷目后正文未归顶')
	reading.scrollTop = 400
	toc.click()
	const current = await waitFor(() => document.querySelector('nav[aria-label="史料卷目录"] [aria-current="true"]'))
	current.click()
	check(reading.scrollTop === 0, '重复点击当前卷未归顶')
	directoryTab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
	check(Boolean(await waitFor(() => document.querySelector('[aria-label="史料目录"] button'))), '目录页未显示卷目')
	return 'corpus reader: PASS'
})()
