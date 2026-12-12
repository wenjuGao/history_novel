"use client"

import { useParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"

function segments(text: string, limit: number) {
	const result: string[] = []
	let part = ""
	for (const char of text.replace(/【\s*虚构\s*】/gu, "").replace(/^#+\s*/gm, "")) {
		if (part.length + char.length > limit) {
			result.push(part)
			part = ""
		}
		part += char
		if (part.length >= limit * 0.55 && /[。！？；\n]/.test(char)) {
			result.push(part)
			part = ""
		}
	}
	return [...result, part].map((s) => s.trim()).filter(Boolean)
}

type Player = { controller: AbortController; audio?: HTMLAudioElement; utterance?: SpeechSynthesisUtterance }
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

export function ChapterNarration({ text }: { text: string }) {
	const { projectId } = useParams<{ projectId: string }>()
	const active = useRef<Player | null>(null)
	const [cloud, setCloud] = useState(false)
	const [consent, setConsent] = useState(false)
	const rate = useRef(1)
	const [state, setState] = useState<"idle" | "loading" | "playing" | "paused">("idle")
	const [message, setMessage] = useState("")
	useEffect(() => {
		setState("idle")
		setMessage("")
		return () => {
			dispose(active.current)
			active.current = null
		}
	}, [text, projectId])
	function stop(note = "") {
		dispose(active.current)
		active.current = null
		setState("idle")
		setMessage(note)
	}
	function play() {
		const chunks = segments(text, cloud ? 450 : 100)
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
				<option value="cloud">千问语音 · Cherry</option>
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
					同意将本章正文分段发送至百炼合成语音，另行计费。
				</label>
			)}
		</div>
	)
}
