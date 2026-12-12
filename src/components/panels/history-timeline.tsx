"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Minus, Plus, Scan } from "lucide-react";
import { Button } from "@/components/ui/button";
import { astronomicalToHistorical } from "@/lib/history-time";
import {
	dynasties, eras, firstTimelineYear, fullTimeline, lastTimelineYear, packTimelineRows,
	rulers, scopeWindow, selectedYears, timelineSources, timelineWindow, timelineYear,
	type TimelineBar, type TimelineWindow,
} from "@/lib/history-timeline";
import { cn } from "@/lib/utils";

const layers = [
	{ label: "朝代与政权", bars: dynasties, color: "bg-primary/25 hover:bg-primary/40", dot: "bg-primary" },
	{ label: "帝王在位", bars: rulers, color: "bg-chart-2/25 hover:bg-chart-2/40", dot: "bg-chart-2" },
	{ label: "年号", bars: eras, color: "bg-chart-3/30 hover:bg-chart-3/50", dot: "bg-chart-3" },
];
const overview = packTimelineRows(dynasties, firstTimelineYear, lastTimelineYear);
const tickSteps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];

type Range = { start: number; end: number };
type Drag = { pointer: number; x: number; anchor: number; view: TimelineWindow; mode: "pan" | "select" | "overview" };
type Hover = { x: number; y: number; year: number; label?: string };

function rangeLabel({ start, end }: Range) {
	return start === end ? timelineYear(start) : `${timelineYear(start)}—${timelineYear(end)}`;
}

function barLabel(bar: TimelineBar, isRuler: boolean) {
	const name = bar.polity === bar.name ? bar.name : `${bar.polity} · ${bar.name}`;
	if (isRuler) return `${name}｜即位 ${timelineYear(bar.start)} · 离位 ${timelineYear(bar.end)}`;
	return `${name}｜${rangeLabel(bar)}`;
}

function position(range: Range, view: TimelineWindow) {
	const left = Math.max(0, range.start - view.start);
	const right = Math.min(view.length, range.end - view.start + 1);
	return { left: `${100 * left / view.length}%`, width: `${100 * (right - left) / view.length}%` };
}

function yearAt(x: number, width: number, view: TimelineWindow) {
	const index = Math.floor(x / width * view.length);
	return view.start + Math.max(0, Math.min(view.length - 1, index));
}

function zoom(view: TimelineWindow, factor: number, anchor?: number) {
	const scaled = view.length * factor;
	const length = Math.max(1, Math.min(fullTimeline.length, factor < 1 ? Math.floor(scaled) : Math.round(scaled)));
	if (anchor === undefined) return timelineWindow(view.start + (view.length - 1) / 2, length);
	const start = view.start + Math.floor(anchor * view.length) - Math.floor(anchor * length);
	return timelineWindow(start + (length - 1) / 2, length);
}

export function HistoryTimeline({
	from, to, onSelect,
}: {
	from: string;
	to: string;
	onSelect: (from: string, to: string) => void;
}) {
	const plot = useRef<HTMLDivElement>(null);
	const drag = useRef<Drag | null>(null);
	const [width, setWidth] = useState(640);
	const [hover, setHover] = useState<Hover | null>(null);
	const [brush, setBrush] = useState<Range | null>(null);
	const [viewport, setViewport] = useState<{ from: string; to: string; view: TimelineWindow } | null>(null);
	const focus = scopeWindow(from, to);
	// 手填年份后重新定位。图中框选时保持当前视野，便于连续微调。
	const view = viewport?.from === from && viewport.to === to ? viewport.view : focus ?? fullTimeline;
	const { start, length } = view;
	const end = start + length - 1;
	const selection = brush ?? selectedYears(from, to);
	const showSelection = selection && selection.start <= end && selection.end >= start;
	const showEras = length <= 60;
	const tickStep = tickSteps.find((step) => step * Math.max(2, Math.floor(width / 74)) >= length) ?? 2000;
	const ticks = Array.from({ length }, (_, index) => start + index)
		.filter((year) => year === 1 || astronomicalToHistorical(year) % tickStep === 0);

	function navigate(next: TimelineWindow) {
		setHover(null);
		setViewport({ from, to, view: next });
	}

	function select(range: Range, fit = false) {
		const from = String(astronomicalToHistorical(range.start));
		const to = String(astronomicalToHistorical(range.end));
		setViewport({ from, to, view: fit ? scopeWindow(from, to) ?? view : view });
		setHover(null);
		onSelect(from, to);
	}

	useEffect(() => {
		const element = plot.current!;
		const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		const element = plot.current!;
		function wheel(event: WheelEvent) {
			if (event.ctrlKey || !event.deltaY || drag.current) return;
			const rect = element.getBoundingClientRect();
			const next = zoom(view, event.deltaY < 0 ? 0.65 : 1.55, (event.clientX - rect.left) / rect.width);
			if (next.length === length) return;
			event.preventDefault();
			setHover(null);
			setViewport({ from, to, view: next });
		}
		element.addEventListener("wheel", wheel, { passive: false });
		return () => element.removeEventListener("wheel", wheel);
	}, [from, to, view, length]);

	function begin(event: PointerEvent<HTMLDivElement>, overview: boolean) {
		if (!event.isPrimary || event.button !== 0) return;
		const rect = event.currentTarget.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const anchor = yearAt(x, rect.width, overview ? fullTimeline : view);
		const mode = overview ? "overview" : event.shiftKey ? "pan" : "select";
		drag.current = { pointer: event.pointerId, x, anchor, view, mode };
		// 让色条上的轻触仍然产生正常的按钮点击。
		const button = (event.target as Element).closest("button");
		(button ?? event.currentTarget).setPointerCapture(event.pointerId);
		setHover(null);
	}

	function move(event: PointerEvent<HTMLDivElement>) {
		const rect = event.currentTarget.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const active = drag.current;
		if (!active) {
			if (event.currentTarget !== plot.current || event.pointerType === "touch") return;
			const label = (event.target as Element).closest("button")?.getAttribute("aria-label");
			setHover({ x, y: event.clientY - rect.top, year: yearAt(x, rect.width, view), label: label ?? undefined });
			return;
		}
		if (active.pointer !== event.pointerId) return;
		if (Math.abs(x - active.x) < 3 && !event.currentTarget.hasPointerCapture(event.pointerId)) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		if (active.mode === "select") {
			const year = yearAt(x, rect.width, active.view);
			setBrush({ start: Math.min(active.anchor, year), end: Math.max(active.anchor, year) });
		} else {
			if (active.mode === "overview" && active.view.length === fullTimeline.length) {
				const year = yearAt(x, rect.width, fullTimeline);
				navigate(timelineWindow((active.anchor + year) / 2, Math.abs(active.anchor - year) + 1));
				return;
			}
			const span = active.view.length;
			const scale = active.mode === "overview" ? fullTimeline.length : -span;
			const offset = Math.round((x - active.x) / rect.width * scale);
			navigate(timelineWindow(active.view.start + (span - 1) / 2 + offset, span));
		}
	}

	function cancel() {
		drag.current = null;
		setBrush(null);
		setHover(null);
	}

	function finish(event: PointerEvent<HTMLDivElement>) {
		const active = drag.current;
		if (!active || event.pointerId !== active.pointer) return;
		if (active.mode === "select" && event.currentTarget.hasPointerCapture(event.pointerId)) {
			const rect = event.currentTarget.getBoundingClientRect();
			const year = yearAt(event.clientX - rect.left, rect.width, active.view);
			select({ start: Math.min(active.anchor, year), end: Math.max(active.anchor, year) });
		}
		if (active.mode === "overview" && Math.abs(event.clientX - event.currentTarget.getBoundingClientRect().left - active.x) < 3) {
			navigate(timelineWindow(active.anchor, length === fullTimeline.length ? 300 : length));
		}
		cancel();
	}

	return (
		<div className="min-w-0 rounded-lg border bg-card text-xs" aria-label="中国历史时间线">
			<div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
					<h2 className="text-sm font-semibold">中国历史时间线</h2>
					<span className="tabular-nums text-muted-foreground">{rangeLabel({ start, end })}</span>
				</div>
				<div className="flex items-center gap-1">
					<Button type="button" variant="ghost" size="sm" disabled={!focus}
						onClick={() => focus && navigate(focus)}>定位选区</Button>
					<Button type="button" variant="ghost" size="icon" className="size-7" aria-label="缩小时间线"
						disabled={length === fullTimeline.length} onClick={() => navigate(zoom(view, 2))}><Minus /></Button>
					<Button type="button" variant="ghost" size="icon" className="size-7" aria-label="放大时间线"
						disabled={length === 1} onClick={() => navigate(zoom(view, 0.5))}><Plus /></Button>
					<Button type="button" variant="ghost" size="icon" className="size-7" aria-label="全览" title="全览"
						onClick={() => navigate(fullTimeline)}><Scan /></Button>
				</div>
			</div>
			<div className="mx-3 flex flex-wrap items-center gap-x-4 gap-y-1 pb-2 text-[11px] text-muted-foreground">
				{layers.map((layer) => (
					<span key={layer.label} className="inline-flex items-center gap-1.5">
						<span className={cn("size-2 rounded-sm", layer.dot)} />
						{layer.label}{layer.bars === eras && !showEras && "（60 年内显示）"}
					</span>
				))}
			</div>
			<div ref={plot} role="region" aria-label="历史图表" tabIndex={0}
				className="relative mx-3 touch-pan-y cursor-crosshair select-none border-y outline-offset-2"
				onPointerDown={(event) => begin(event, false)} onPointerMove={move}
				onPointerCancel={cancel} onPointerUp={finish} onPointerLeave={() => setHover(null)}
				onKeyDown={(event) => {
					if (event.key === "Escape") cancel();
					if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
						event.preventDefault();
						const offset = Math.ceil(length / 4) * (event.key === "ArrowLeft" ? -1 : 1);
						navigate(timelineWindow((start + end) / 2 + offset, length));
					}
				}}>
				<div className="relative h-8 bg-muted/40">
					{selection && showSelection && (
						<div className="absolute inset-y-0 bg-primary/10" style={position(selection, view)} />
					)}
				</div>
				{ticks.map((year) => {
					const x = (year - start + 0.5) / length * width;
					return (
						<div key={year} className="pointer-events-none absolute inset-y-0 border-l border-border/80"
							style={{ left: x }}>
							<span className="absolute top-2 whitespace-nowrap bg-card/90 px-0.5 text-[10px] tabular-nums text-muted-foreground"
								style={{ transform: x < 27 ? "none" : x > width - 27 ? "translateX(-100%)" : "translateX(-50%)" }}>
								{timelineYear(year)}
							</span>
						</div>
					);
				})}
				{layers.slice(0, showEras ? 3 : 2).map((layer) => {
					const rows = packTimelineRows(layer.bars, start, end);
					const isRuler = layer.bars === rulers;
					return (
						<section key={layer.label} aria-label={layer.label} className="relative space-y-1 border-t py-2">
							{!rows.length && <p className="text-muted-foreground">本段暂无{layer.label}记录</p>}
							{rows.map((row, index) => (
								<div key={index} className={cn("relative", length > 600 ? "h-4" : "h-6")}>
									{row.map((bar) => {
										const label = barLabel(bar, isRuler);
										const span = Math.min(bar.end, end) - Math.max(bar.start, start) + 1;
										const pixels = width * span / length;
										const name = layer.bars === dynasties ? bar.name : `${bar.polity} · ${bar.name}`;
										const selected = selection?.start === bar.start && selection.end === bar.end;
										return (
											<button key={label} type="button" aria-label={label} aria-pressed={selected}
												onClick={() => select(bar, true)}
												className={cn("absolute inset-y-0 min-w-px cursor-pointer overflow-hidden rounded-sm border-r border-card/80 text-center text-[11px] whitespace-nowrap focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:ring-1 aria-pressed:ring-primary aria-pressed:ring-inset", layer.color)}
												style={position(bar, view)}>
												{pixels > bar.name.length * 12 + 6 && (
													<span className="pointer-events-none block truncate px-1">
														{pixels > name.length * 12 + 8 ? name : bar.name}
														{isRuler && pixels > name.length * 12 + 110 && `  ${rangeLabel(bar)}`}
													</span>
												)}
											</button>
										);
									})}
								</div>
							))}
						</section>
					);
				})}
				{selection && showSelection && (
					<div className="pointer-events-none absolute inset-y-0 min-w-px border-x border-primary/80 bg-primary/5"
						style={position(selection, view)} />
				)}
				{hover && (
					<>
						<div className="pointer-events-none absolute inset-y-0 border-l border-dashed border-foreground/60" style={{ left: hover.x }} />
						<div className="pointer-events-none absolute z-20 max-w-full rounded-md border bg-popover px-3 py-2 text-popover-foreground shadow-md"
							style={{ left: Math.max(0, Math.min(hover.x - 90, width - 282)), top: hover.y + 14 }}>
							<strong>{timelineYear(hover.year)}</strong>
							{hover.label && <p className="mt-1">{hover.label}</p>}
						</div>
					</>
				)}
				{brush && (
					<span className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 rounded bg-primary px-2 py-1 whitespace-nowrap text-primary-foreground">
						{rangeLabel(brush)}
					</span>
				)}
			</div>
			<div className="relative mx-3 mt-3 h-9 touch-pan-y cursor-grab overflow-hidden rounded border bg-muted/60 active:cursor-grabbing"
				aria-label="全史缩略图" onPointerDown={(event) => begin(event, true)}
				onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel}>
				{overview.map((row, index) => (
					<div key={index} className="relative" style={{ height: `${100 / overview.length}%` }}>
						{row.map((bar) => <span key={bar.name} className="absolute inset-y-0 border-r border-card bg-primary/35" style={position(bar, fullTimeline)} />)}
					</div>
				))}
				<div className="absolute inset-y-0 min-w-1 rounded-sm border-2 border-primary bg-primary/10 shadow-[0_0_0_100vw_var(--overlay)] [--overlay:color-mix(in_srgb,var(--card)_55%,transparent)]"
					style={position({ start, end }, fullTimeline)} />
			</div>
			<div className="flex flex-wrap justify-between gap-2 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
				<p>拖选年份或点击色条填入范围 · 滚轮缩放 · {length === fullTimeline.length ? "在缩略图上框选放大" : "拖动缩略图平移"}</p>
				<details>
					<summary className="w-fit cursor-pointer">纪年口径与来源</summary>
					<p className="mt-2">起讫年份均计入色条。离位年包括退位、被废或去世等情形。先秦早期采用约年，帝王和年号以已收录资料为准。</p>
					<ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
						{Object.entries(timelineSources).map(([label, url]) => (
							<li key={label}><a className="underline" href={url} target="_blank" rel="noreferrer">{label}</a></li>
						))}
					</ul>
				</details>
			</div>
		</div>
	);
}
