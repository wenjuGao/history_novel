/** 投稿发布平台配置：仅包含可公开的入口地址与规则提示，前后端共用。规则核实于 2026-12，以平台最新公告为准。 */
export const PUBLISH_PLATFORMS = [
	{
		id: 'qidian',
		name: '起点（阅文）',
		studioUrl: 'https://write.qq.com/portal/login',
		studioLabel: '打开阅文作家专区',
		notes: [
			'作家专区可创建作品、上传章节并申请签约。',
			'AI 生成内容须遵守平台发布规范与《人工智能生成合成内容标识办法》的标识要求。',
		],
	},
	{
		id: 'fanqie',
		name: '番茄小说',
		studioUrl: 'https://fanqienovel.com/main/writer/login',
		studioLabel: '打开番茄作家专区',
		notes: [
			'作家后台支持新建章节、草稿与定时发布，并提供智能内容预检。',
			'AI 生成内容须按平台规则声明并标识。',
		],
	},
	{
		id: 'jjwxc',
		name: '晋江文学城',
		studioUrl: 'https://my.jjwxc.net',
		studioLabel: '打开晋江作者后台',
		notes: [
			'晋江仅允许校对、要素、粗纲级别的 AI 辅助，AI 生成正文属违规（2025 年试行公告），违规可锁章、禁榜并退还订阅收入。',
			'平台会用多种检测工具复核涉嫌 AI 写作的作品，发布前务必通过自检并留存创作底稿。',
		],
		strictAi: true,
	},
	{
		id: 'qimao',
		name: '七猫小说',
		studioUrl: 'https://zuozhe.qimao.com',
		studioLabel: '打开七猫作家专区',
		notes: [
			'后台上传满 30000 字后可申请签约；也可按编辑要求内投大纲与 2 万字正文。',
			'AI 生成内容须按平台规则声明并标识。',
		],
	},
];

export const PLATFORM_IDS = PUBLISH_PLATFORMS.map((platform) => platform.id);

/** 正文按平台投稿习惯输出纯文本：去掉 Markdown 记号，段落之间保留单个空行。 */
export function stripMarkdown(text) {
	return String(text ?? '')
		.replace(/\r\n/g, '\n')
		.replace(/^#{1,6}\s+/gm, '')
		.replace(/^>\s?/gm, '')
		.replace(/`{1,3}([^`\n]+)`{1,3}/g, '$1')
		.replace(/\*\*([^*\n]+)\*\*/g, '$1')
		.replace(/__([^_\n]+)__/g, '$1')
		.replace(/\*([^*\n]+)\*/g, '$1')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

export function formatChapterText(index, title, content) {
	return `第${index}章 ${title}\n\n${stripMarkdown(content)}`;
}

/** chapters: Array<{ index: number; title: string; content: string }>；整本复制与 TXT 下载共用。 */
export function formatManuscriptText(bookTitle, chapters) {
	const head = bookTitle ? `${bookTitle}\n\n` : '';
	const body = chapters.map((chapter) => formatChapterText(chapter.index, chapter.title, chapter.content)).join('\n\n');
	return head + body;
}
