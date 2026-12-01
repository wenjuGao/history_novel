# 史稿本地使用手册

先启动工作台，就可以创建作品。需要按年份查找历史人物和事件时，再准备古籍并建立索引。使用 AI 生成剧情、章纲或正文时，在工作台里配置百炼 API Key。

## 1. 项目环境初始化

以下命令适用于 Windows PowerShell、Linux Bash 和 macOS Zsh。安装 **Node.js 22 或更新版本**，npm 随 Node.js 提供。SQLite 随项目依赖安装，工作台会在本机创建数据库。

如果还没有下载项目，在准备存放代码的目录打开终端，安装 Git 后运行以下命令。把 `xx` 换成项目的 Git 仓库地址。

```sh
git clone "xx" history_novel
```

进入项目目录并检查版本。这里把 `xx` 换成 `history_novel` 的上一级目录路径，保留双引号。

```sh
cd "xx/history_novel"
node --version
npm --version
```

首次安装，或者更新代码后发现缺少依赖时，运行下面这条命令。当前锁文件会让 `npm ci` 报缺少依赖。以下命令保留现有锁文件，使用 `better-sqlite3` 包内对应操作系统和架构的预编译文件。

```sh
npm install --ignore-scripts --no-save --no-audit --no-fund
```

## 2. 项目启动步骤

在项目目录执行 `npm run dev`。看到 `Ready` 后，打开 [史稿工作台](http://127.0.0.1:3000)。保持启动窗口运行，按 `Ctrl+C` 停止服务。下次打开工作台时，直接运行同一个启动命令即可。

如果 3000 端口已被其他程序占用，可以换到 3001。

```sh
npm run dev -- --port 3001
```

换端口后打开 [3001 端口的工作台](http://127.0.0.1:3001)。

## 3. 配置百炼模型

打开左下角「设置」，填入百炼 API Key，选择正文和提取模型后保存。整理资料和阅读已有正文可以直接在本机进行。使用模型时，按页面提示确认将本次所需的资料发送到百炼。

如果你的 Key 属于百炼 Token Plan，在项目目录新建 `.env.local`，把下面这行加进去，然后重启服务。常规按量 Key 使用默认端点。密钥可以继续通过页面「设置」保存。[项目模型说明](../README.md#百炼模型)

```dotenv
BAILIAN_BASE_URL=https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1
```

## 4. 下载古籍并建立索引

默认书单是二十四史加《资治通鉴》，共 25 部、3,563 卷，包括 332 卷《明史》。下载脚本从维基文库获取原文、卷次和出处。选择作品年代后，工作台根据年份索引列出候选记事，采用前可以打开原文核对。[项目书单](../data/catalog/history-books.json) · [史料来源](corpus-sources.md)

另开一个终端窗口进入项目目录，运行采集。下载中断后，可以重跑同一条命令续采。

```sh
npm run corpus:fetch
```

采集结束后运行 `npm run corpus:check`。它只检查本地卷页是否齐全、文件和出处是否通过校验。输出 `"complete": false` 时，查看 `books` 和 `errors` 定位缺卷或失败的书。

看到 `"complete": true` 后，依次执行下面三条命令。第一条把原文写入本地数据库，后两条建立人物及年份索引。这些步骤都在本机运行，无需模型额度。

```sh
npm run corpus:index
npm run corpus:persons
npm run corpus:years
```

入库后，左侧「史料」可按书名和卷次查看原文。已有作品在「参考资料」的古籍区点击「固定到本项目」或「重新固定到本项目」，即可采用本机古籍。

## 5. 从选题写到第一章

1. 在工作台创建作品，从「范围与史料」填写起止年份，按需要填写区域。
2. 在「参考资料」里绑定古籍。地方志、家谱、笔记等自备材料可以通过「补充资料（本机上传）」添加。历史资料支持 TXT 和 Markdown，单个文件最多 32 MB。
3. 在「事件」里按年份找候选，核对原文后采用。在「人物」里检查事件带出的人物，按故事需要补充设定。
4. 选定「剧情提案」，生成并审阅「章纲」。已固定参考小说的作品，需要在「参考资料」确认写作规格后再生成。
5. 到章节页确认方案并开始逐章写作。审阅并接受当前章后，再推进下一章。需要保存独立文稿时，点击「导出全文」下载 Markdown。

## 6. 常见报错

| 现象 | 处理方式 |
| --- | --- |
| `npm ci` 报 `EUSAGE` 或缺少 `@emnapi`，或 Windows 上 `npm install` 报 `node-gyp` 找不到 Visual Studio | 使用第 1 节的安装命令。Windows x64 和 ARM64 均有包内预编译文件。 |
| `corpus:index` 报找不到 `report.json` | 先完成 `npm run corpus:fetch`。采集脚本会在 `data/local/corpus/wikisource` 下生成报告和卷页快照。 |
| `corpus:fetch` 报 `Network error after 3 retries: fetch failed` | 检查是否能访问维基文库。如果本机已有 HTTP 代理，按下方步骤让采集进程使用代理。 |
| 史料页能读原文，事件页却没有候选 | 确认已经执行 `corpus:persons` 和 `corpus:years`，并在当前作品固定古籍。如果所选年代仍没有候选，可以上传补充史料并手工录入事件。 |

使用本机 HTTP 代理时，在项目目录新建 `.env.corpus-local`，写入下方配置，把 `xx` 换成代理软件显示的实际端口。配置只供下面这次采集命令读取。请使用支持 `--use-env-proxy` 的 Node.js 版本，例如 `22.23.1`。

```dotenv
HTTPS_PROXY=http://127.0.0.1:xx
```

```sh
node --env-file=.env.corpus-local --use-env-proxy scripts/fetch-history.mjs
```

## 7. 本地数据与备份

- `data/local/workspace.sqlite` 保存作品、已导入文本、正文和索引。
- `data/local/corpus/wikisource/` 保存古籍下载文件和采集报告。
- `data/local/model-settings.json` 保存网页设置中的模型配置和 Key，应与外发资料分开保管。

备份本机作品时，先停止工作台和仍在运行的采集、索引任务，再复制 `data/local`。如果只需要把小说正文交给别人，用章节页的「导出全文」。
