"use client"

import { useParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { narrationSegments, narrationText } from "@/lib/narration-text.mjs"

type Player = { controller: AbortController; audio?: HTMLAudioElement; utterance?: SpeechSynthesisUtterance }
type SpeechInfo = { billingMode: string; voice: string }
type ChapterAudio = {
	chapterId: string
	status: "none" | "queued" | "running" | "done" | "failed" | "stopped"
	totalSegments: number
	doneSegments: number
	sourceHash: string
	format: string | null
	bytes: number | null
	hasAudio: boolean
	error: string | null
	updatedAt: number
}

function dispose(player: Player | null) {
	if (!player) return
	player.controller.abort()
	if (player.audio) {
		player.audio.pause()
		player.audio.removeAttribute("src")
	}
	if (player.utterance) {
		window.speechSynthesis.cancel()
		if (window.speechSynthesis.paused) window.speechSynthesis.resume()
	}
}

function formatBytes(bytes: number) {
	if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
	return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function ChapterNarration({
	text,
	chapterId,
	chapterTitle = "",
	chapterNumber = 0,
}: {
	text: string
	chapterId: string
	chapterTitle?: string
	chapterNumber?: number
}) {
	const { projectId } = useParams<{ projectId: string }>()
	const active = useRef<Player | null>(null)
	const [cloud, setCloud] = useState(false)
	const [consent, setConsent] = useState(false)
	const [speech, setSpeech] = useState<SpeechInfo | null>(null)
	const rate = useRef(1)
	const [state, setState] = useState<"idle" | "loading" | "playing" | "paused">("idle")
	const [message, setMessage] = useState("")
	const [audio, setAudio] = useState<ChapterAudio | null>(null)
	const [audioBusy, setAudioBusy] = useState(false)
	const [audioMessage, setAudioMessage] = useState("")
	const [textHash, setTextHash] = useState("")
	useEffect(() => {
		let alive = true
		void fetch("/api/models", { cache: "no-store" })
			.then(async (response) => (response.ok ? ((await response.json()) as { speech?: SpeechInfo | null }) : null))
			.then((data) => {
				if (alive && data?.speech) setSpeech(data.speech)
			})
			.catch(() => {})
		return () => {
			alive = false
		}
	}, [])
	const tokenPlan = speech?.billingMode === "token-plan"
	useEffect(() => {
		let alive = true
		const normalized = narrationText(text).trim()
		if (!normalized || !globalThis.crypto?.subtle) {
			setTextHash("")
			return
		}
		crypto.subtle
			.digest("SHA-256", new TextEncoder().encode(normalized))
			.then((digest) => {
				if (!alive) return
				setTextHash(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""))
			})
			.catch(() => {
				if (alive) setTextHash("")
			})
		return () => {
			alive = false
		}
	}, [text])
	const audioUrl = `/api/projects/${projectId}/chapter-audio?chapterId=${encodeURIComponent(chapterId)}`
	useEffect(() => {
		let alive = true
		setAudio(null)
		setAudioMessage("")
		void fetch(audioUrl, { cache: "no-store" })
			.then(async (response) => (response.ok ? ((await response.json()) as ChapterAudio) : null))
			.then((data) => {
				if (alive && data) setAudio(data)
			})
			.catch(() => {})
		return () => {
			alive = false
		}
	}, [audioUrl])
	const audioActive = audio?.status === "queued" || audio?.status === "running"
	useEffect(() => {
		if (!audioActive) return
		let alive = true
		const timer = window.setInterval(() => {
			void fetch(audioUrl, { cache: "no-store" })
				.then(async (response) => (response.ok ? ((await response.json()) as ChapterAudio) : null))
				.then((data) => {
					if (alive && data) setAudio(data)
				})
				.catch(() => {})
		}, 1200)
		return () => {
			alive = false
			window.clearInterval(timer)
		}
	}, [audioActive, audioUrl])
	useEffect(() => {
		setState("idle")
		setMessage("")
		return () => {
			dispose(active.current)
			active.current = null
		}
	}, [text, projectId])
	async function generateAudio() {
		if (audioBusy || !consent) return
		setAudioBusy(true)
		setAudioMessage("")
		try {
			const response = await fetch(`/api/projects/${projectId}/chapter-audio`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					action: "generate",
					chapterId,
					chapterTitle,
					chapterNumber,
					text,
					allowExternalTransfer: consent,
				}),
			})
			const data = await response.json()
			if (!response.ok) {
				setAudioMessage(data.error || "提交整章语音失败。")
				return
			}
			setAudio(data as ChapterAudio)
		} catch {
			setAudioMessage("提交整章语音失败。")
		} finally {
			setAudioBusy(false)
		}
	}
	async function stopAudio() {
		setAudioBusy(true)
		try {
			const response = await fetch(`/api/projects/${projectId}/chapter-audio`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ action: "stop", chapterId }),
			})
			const data = await response.json()
			if (response.ok) setAudio(data as ChapterAudio)
			else setAudioMessage(data.error || "停止生成失败。")
		} catch {
			setAudioMessage("停止生成失败。")
		} finally {
			setAudioBusy(false)
		}
	}
	const audioCurrent = audio?.status === "done" && audio.hasAudio && (!textHash || audio.sourceHash === textHash)
	const audioStale = audio?.status === "done" && audio.hasAudio && Boolean(textHash) && audio.sourceHash !== textHash
	const fileUrl = `/api/projects/${projectId}/chapter-audio/file?chapterId=${encodeURIComponent(chapterId)}${audio?.updatedAt ? `&v=${audio.updatedAt}` : ""}`
	const downloadUrl = `${fileUrl}&download=1`
	let audioStatus = ""
	if (audio?.status === "queued") audioStatus = `整章语音排队中，共 ${audio.totalSegments} 段…`
	else if (audio?.status === "running") audioStatus = `整章语音生成中：已完成 ${audio.doneSegments} / ${audio.totalSegments} 段`
	else if (audio?.status === "done" && audio.hasAudio) {
		audioStatus = audioStale
			? `已有整章音频（对应旧正文，${formatBytes(audio.bytes ?? 0)}）`
			: `整章音频已保存到本地（${formatBytes(audio.bytes ?? 0)}）`
	} else if (audio?.status === "failed") {
		audioStatus = `生成中断：${audio.error || "请稍后重试。"}${audio.doneSegments > 0 ? `（已完成 ${audio.doneSegments}/${audio.totalSegments} 段，可继续生成）` : ""}`
	} else if (audio?.status === "stopped") {
		audioStatus = `已停止：已完成 ${audio.doneSegments} / ${audio.totalSegments} 段，可继续生成。`
	}
	const generateLabel = audioBusy
		? "提交中…"
		: audio?.status === "failed" || audio?.status === "stopped"
			? audio.doneSegments > 0
				? "继续生成整章音频"
				: "重新生成整章音频"
			: audioStale
				? "按当前正文重新生成整章音频"
				: "生成整章音频并保存本地"
	function stop(note = "") {
		dispose(active.current)
		active.current = null
		setState("idle")
		setMessage(note)
	}
	function play() {
		const chunks = narrationSegments(text, cloud ? 450 : 100)
		const player: Player = { controller: new AbortController() }
		active.current = player
		const { signal } = player.controller
		let index = 0
		const failed = () => {
			if (!signal.aborted) stop("无法播放，请检查音频权限或切换语音。")
		}
		async function next() {
			if (signal.aborted) return
			if (index === chunks.length) return stop("朗读结束")
			const part = chunks[index++]
			setMessage("第 " + index + " / " + chunks.length + " 段")
			try {
				if (cloud) {
					setState("loading")
					const response = await fetch("/api/projects/" + projectId + "/speech", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						signal,
						body: JSON.stringify({ text: part, allowExternalTransfer: consent }),
					})
					const data = await response.json()
					if (signal.aborted) return
					if (!response.ok) return stop(data.error || "合成失败")
					const audio = (player.audio ??= new Audio())
					audio.src = data.url
					audio.playbackRate = rate.current
					audio.onended = next
					audio.onerror = failed
					await audio.play()
				} else {
					if (!window.speechSynthesis) return stop("当前浏览器不支持系统朗读。")
					const utterance = (player.utterance = new SpeechSynthesisUtterance(part))
					utterance.lang = "zh-CN"
					utterance.voice = window.speechSynthesis.getVoices().find((v) => v.localService && /^zh[-_]CN/i.test(v.lang)) ?? null
					utterance.rate = rate.current
					utterance.onend = next
					utterance.onerror = failed
					window.speechSynthesis.speak(utterance)
				}
				if (!signal.aborted) setState("playing")
			} catch {
				failed()
			}
		}
		void next()
	}
	function toggle() {
		const player = active.current
		if (!player) return play()
		if (state === "playing") {
			if (player.audio) player.audio.pause()
			else window.speechSynthesis.pause()
			setState("paused")
		} else {
			if (player.audio)
				void player.audio.play().catch(() => {
					if (!player.controller.signal.aborted) stop("无法继续播放。")
				})
			else window.speechSynthesis.resume()
			setState("playing")
		}
	}
	return (
		<div className="flex flex-wrap items-center gap-2 text-sm">
			<select
				className="rounded border bg-background p-1.5"
				aria-label="朗读语音"
				disabled={state !== "idle"}
				value={cloud ? "cloud" : "system"}
				onChange={(e) => {
					setCloud(e.target.value === "cloud")
					setConsent(false)
					setMessage("")
				}}
			>
				<option value="system">系统语音</option>
				<option value="cloud">{speech?.voice ? `千问语音 · ${speech.voice}` : "千问语音"}</option>
			</select>
			<select
				className="rounded border bg-background p-1.5"
				aria-label="朗读倍速"
				defaultValue="1"
				onChange={(e) => {
					rate.current = Number(e.target.value)
					if (active.current?.audio) active.current.audio.playbackRate = rate.current
				}}
			>
				{[0.75, 1, 1.25, 1.5, 2].map((n) => (
					<option key={n} value={n}>
						{n}×
					</option>
				))}
			</select>
			<Button size="sm" variant="outline" onClick={toggle} disabled={state === "loading" || (cloud && !consent) || !text.trim()}>
				{state === "idle" ? "朗读正文" : state === "loading" ? "合成中…" : state === "playing" ? "暂停朗读" : "继续朗读"}
			</Button>
			{state !== "idle" && (
				<Button size="sm" variant="ghost" onClick={() => stop()}>
					停止朗读
				</Button>
			)}
			<span role="status" className="text-xs text-muted-foreground">
				{message}
				{!cloud && state !== "idle" ? " · 倍速从下一段生效" : ""}
			</span>
			{cloud && (
				<label className="w-full text-xs">
					<input type="checkbox" checked={consent} disabled={state !== "idle"} onChange={(e) => setConsent(e.target.checked)} />{" "}
					同意将本章正文分段发送至百炼合成语音，{tokenPlan ? "消耗 Token Plan 套餐额度" : "另行计费"}。
				</label>
			)}
			{(cloud || (audio && audio.status !== "none")) && (
				<div className="flex w-full flex-col gap-2 border-t border-border pt-2">
					<div className="flex flex-wrap items-center gap-2">
						{cloud && !audioActive && !audioCurrent && (
							<Button
								size="sm"
								variant="outline"
								onClick={() => void generateAudio()}
								disabled={!consent || audioBusy || !text.trim()}
							>
								{generateLabel}
							</Button>
						)}
						{audioActive && (
							<Button size="sm" variant="ghost" onClick={() => void stopAudio()} disabled={audioBusy}>
								停止整章生成
							</Button>
						)}
						{audioStatus && (
							<span role="status" className="text-xs text-muted-foreground">
								{audioStatus}
							</span>
						)}
						{audioMessage && <span className="text-xs text-destructive">{audioMessage}</span>}
					</div>
					{audio?.status === "done" && audio.hasAudio && (
						<div className="flex flex-wrap items-center gap-2">
							<audio key={fileUrl} controls preload="metadata" src={fileUrl} aria-label="整章音频播放" className="max-w-full" />
							<a className="text-xs underline underline-offset-2" href={downloadUrl}>
								下载整章音频
							</a>
						</div>
					)}
				</div>
			)}
		</div>
	)
}
