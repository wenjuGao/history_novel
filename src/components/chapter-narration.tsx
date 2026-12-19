"use client"

import { useParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { Download, LoaderCircle, Pause, Play, Square, Volume2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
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

function formatTime(seconds: number) {
	if (!Number.isFinite(seconds) || seconds < 0) return "00:00"
	const minutes = Math.floor(seconds / 60)
	const rest = Math.floor(seconds % 60)
	return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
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
	const audioEl = useRef<HTMLAudioElement | null>(null)
	const [cloud, setCloud] = useState(false)
	const [consent, setConsent] = useState(false)
	const [speech, setSpeech] = useState<SpeechInfo | null>(null)
	const rate = useRef(1)
	const [speed, setSpeed] = useState(1)
	const [state, setState] = useState<"idle" | "loading" | "playing" | "paused">("idle")
	const [message, setMessage] = useState("")
	const [audio, setAudio] = useState<ChapterAudio | null>(null)
	const [audioBusy, setAudioBusy] = useState(false)
	const [audioMessage, setAudioMessage] = useState("")
	const [audioPlaying, setAudioPlaying] = useState(false)
	const [audioProgress, setAudioProgress] = useState({ current: 0, duration: 0 })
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
		setAudioPlaying(false)
		setAudioProgress({ current: 0, duration: 0 })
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
	function toggleAudio() {
		const el = audioEl.current
		if (!el) return
		if (el.paused) {
			void el.play().catch(() => setAudioMessage("无法播放整章音频。"))
		} else el.pause()
	}
	function seekAudio(event: React.MouseEvent<HTMLDivElement>) {
		const el = audioEl.current
		if (!el || !Number.isFinite(el.duration)) return
		const rect = event.currentTarget.getBoundingClientRect()
		const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
		el.currentTime = ratio * el.duration
		setAudioProgress((current) => ({ ...current, current: ratio * (el.duration || 0) }))
	}
	const voiceLabel = cloud ? (speech?.voice ? `千问语音 · ${speech.voice}` : "千问语音") : "系统语音"
	const narrationSummary = `${voiceLabel} · ${speed}× · 按段朗读，可暂停续播${!cloud && state !== "idle" ? " · 倍速从下一段生效" : ""}${message ? ` · ${message}` : ""}`
	const duration = audioProgress.duration || 0
	const progressPercent = duration > 0 ? Math.min(100, (audioProgress.current / duration) * 100) : 0
	const showAudioRow = cloud || Boolean(audio && audio.status !== "none")
	const playLabel = state === "idle" ? "朗读正文" : state === "loading" ? "合成中" : state === "playing" ? "暂停朗读" : "继续朗读"
	return (
		<section className="flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xs" aria-label="朗读与整章音频">
			<div className="flex flex-wrap items-center gap-2.5 px-3 py-2.5">
				<button
					type="button"
					className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:opacity-50"
					onClick={toggle}
					disabled={state === "loading" || (cloud && !consent) || !text.trim()}
					title={playLabel}
					aria-label={playLabel}
				>
					{state === "loading" ? (
						<LoaderCircle size={15} className="animate-spin" aria-hidden />
					) : state === "playing" ? (
						<Pause size={15} className="fill-current" aria-hidden />
					) : (
						<Play size={15} className="fill-current" aria-hidden />
					)}
				</button>
				<span className="flex min-w-0 flex-1 flex-col">
					<strong className="text-[12.5px] font-semibold text-foreground">朗读正文</strong>
					<small className="text-[11px] leading-relaxed text-muted-foreground">{narrationSummary}</small>
				</span>
				<div className="flex flex-wrap items-center gap-1.5">
					<select
						className="h-7 rounded-[7px] border border-input bg-transparent px-2 text-[11.5px] outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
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
						className="h-7 rounded-[7px] border border-input bg-transparent px-2 text-[11.5px] outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
						aria-label="朗读倍速"
						value={speed}
						onChange={(e) => {
							const next = Number(e.target.value)
							setSpeed(next)
							rate.current = next
							if (active.current?.audio) active.current.audio.playbackRate = next
						}}
					>
						{[0.75, 1, 1.25, 1.5, 2].map((n) => (
							<option key={n} value={n}>
								{n}×
							</option>
						))}
					</select>
					{state !== "idle" && (
						<Button size="xs" variant="ghost" onClick={() => stop()}>
							<Square size={11} aria-hidden />停止朗读
						</Button>
					)}
				</div>
			</div>
			{cloud && (
				<label className="flex items-start gap-2 px-3 pb-2 text-[11px] leading-relaxed text-muted-foreground">
					<Checkbox className="mt-0.5" checked={consent} disabled={state !== "idle"} onCheckedChange={(e) => setConsent(e === true)} />
					<span>同意将本章正文分段发送至百炼合成语音，{tokenPlan ? "消耗 Token Plan 套餐额度" : "另行计费"}。</span>
				</label>
			)}
			{showAudioRow && (
				<>
					<div className="flex flex-wrap items-center gap-2.5 border-t border-border bg-[color-mix(in_oklab,var(--card)_65%,var(--surface))] px-3 py-2">
						<span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-foreground">
							<Volume2 size={14} aria-hidden />
							整章音频
						</span>
						{audio?.status === "done" && audio.hasAudio && (
							<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
								<button
									type="button"
									className="grid size-[26px] shrink-0 place-items-center rounded-full bg-primary/10 text-primary transition-colors hover:bg-primary/15"
									onClick={toggleAudio}
									aria-label={audioPlaying ? "暂停整章音频" : "播放整章音频"}
								>
									{audioPlaying ? <Pause size={12} className="fill-current" aria-hidden /> : <Play size={12} className="fill-current" aria-hidden />}
								</button>
								<span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">{formatTime(audioProgress.current)}</span>
								<div
									role="slider"
									aria-label="整章音频进度"
									aria-valuemin={0}
									aria-valuemax={Math.round(duration) || 0}
									aria-valuenow={Math.round(audioProgress.current) || 0}
									className="relative h-1 min-w-[80px] flex-1 cursor-pointer rounded-full bg-muted"
									onClick={seekAudio}
								>
									<i className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${progressPercent}%` }} />
									<span
										className="absolute top-1/2 size-[9px] -translate-y-1/2 rounded-full border-2 border-primary bg-surface"
										style={{ left: `calc(${progressPercent}% - 4px)` }}
									/>
								</div>
								<span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">{formatTime(duration)}</span>
								<audio
									ref={audioEl}
									key={fileUrl}
									src={fileUrl}
									preload="metadata"
									className="hidden"
									onPlay={() => setAudioPlaying(true)}
									onPause={() => setAudioPlaying(false)}
									onEnded={() => setAudioPlaying(false)}
									onTimeUpdate={(event) => {
										const el = event.currentTarget
										setAudioProgress((current) => ({
											current: el.currentTime,
											duration: Number.isFinite(el.duration) ? el.duration : current.duration,
										}))
									}}
									onLoadedMetadata={(event) => {
										const el = event.currentTarget
										setAudioProgress((current) => ({
											...current,
											duration: Number.isFinite(el.duration) ? el.duration : current.duration,
										}))
									}}
									onError={() => {
										setAudioPlaying(false)
										setAudioMessage("无法播放整章音频。")
									}}
								/>
								<a className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary hover:underline" href={downloadUrl}>
									<Download size={13} aria-hidden />
									下载
								</a>
							</div>
						)}
						<div className="ml-auto flex flex-wrap items-center gap-2">
							{cloud && !audioActive && !audioCurrent && (
								<Button size="xs" variant="outline" onClick={() => void generateAudio()} disabled={!consent || audioBusy || !text.trim()}>
									{audioBusy ? <LoaderCircle className="animate-spin" aria-hidden /> : <Volume2 aria-hidden />}
									{generateLabel}
								</Button>
							)}
							{audioActive && (
								<Button size="xs" variant="ghost" onClick={() => void stopAudio()} disabled={audioBusy}>
									<Square size={11} aria-hidden />
									停止整章生成
								</Button>
							)}
							{!audio && cloud && <span className="text-[10.5px] text-muted-foreground">将按段合成并合并为完整音频</span>}
						</div>
					</div>
					{(audioStatus || audioMessage) && (
						<p
							className={cn(
								"border-t border-dashed border-border px-3 pb-2 pt-1.5 text-[10.5px] leading-relaxed",
								audioMessage && !audioStatus ? "text-destructive" : "text-muted-foreground/80",
							)}
						>
							{audioStatus}
							{audioCurrent ? "，与当前正文一致；改写正文后需按当前正文重新生成。" : ""}
							{audioMessage && <span className="text-destructive">{audioStatus ? " " : ""}{audioMessage}</span>}
						</p>
					)}
				</>
			)}
		</section>
	)
}
