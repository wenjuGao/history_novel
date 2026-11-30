"use client";

import { useEffect, useMemo, useRef, useState, type JSX, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { historicalYears } from "@/lib/history-time";

export type BandBucket = {
	/** 历史纪年：公元前为负、没有公元 0 年。 */
	year: number;
	/** 体现性格与风貌的记事条数。 */
	tier1: number;
	/** 战政行动记事条数。 */
	tier2: number;
	/** 除拜赠谥等事务性记事条数。 */
	tier3: number;
	/** 三层里各自已采用的条数：深色段就是这几项。 */
	adopted1: number;
	adopted2: number;
	adopted3: number;
	/** 该年有死亡记事的条数，柱顶会插一个小三角。 */
	deaths: number;
	/** 该年去重后出现的人数。 */
	people: number;
};
export type BandEra = { era: string; from: number; to: number };
export type BandRange = { from: number; to: number };

/** 一格柱子覆盖的年份闭区间与合计条数：并档后画柱、命中、提示都只认它。 */
type Column = {
	from: number;
	to: number;
	tier1: number;
	tier2: number;
	tier3: number;
	adopted1: number;
	adopted2: number;
	adopted3: number;
	deaths: number;
	people: number;
	total: number;
};

type DragMode = "new" | "move" | "l" | "r";

/** 拖动全程记在 ref 里：父组件回写区间会重渲染本组件，进行中的拖动不能被那次渲染取消。 */
type Drag = { mode: DragMode; anchor: Column; anchorYear: number; from0: number; to0: number; moved: number; next: BandRange | null };

type Tip = { column: number; x: number; y: number };

const padX = 5;
const ribbonH = 14;
const ribbonGap = 4;
const axisH = 14;
const tipWidth = 252;
const tipHeight = 62;
const handleW = 7;
const handleHit = 5;
/** 已采用三层压得深、未采用三层压得浅，一眼看出哪几年还没消化。 */
const adoptedOpacity = [1, 0.72, 0.45];
const pendingOpacity = [0.3, 0.38, 0.24];

function yearText(year: number) {
	return year < 0 ? `公元前${-year}年` : `${year}年`;
}

/** 刻度与标题用短纪年：只多一个「前」字，密排时才挤得下。 */
function shortYear(year: number) {
	return year < 0 ? `前${-year}` : `${year}`;
}

/** 历史纪年没有公元零年，横轴位置只能按「跳过 0 之后的年序」换算，否则公元前后会错位一格。 */
function posOf(year: number, from: number) {
	const shift = (value: number) => (value < 0 ? value + 1 : value);
	return shift(year) - shift(from);
}

function clamp(value: number, low: number, high: number) {
	return Math.min(high, Math.max(low, value));
}

export function EventDensityBand(props: {
	/** 整个时间阶段，即横轴范围。 */
	band: BandRange;
	/** 只含有记事之年，按 year 升序；缺的年份照样占一格。 */
	buckets: BandBucket[];
	/** 年号缎带，闭区间，覆盖 band。 */
	eras: BandEra[];
	/** 当前列表区间，一定落在 band 内。 */
	range: BandRange;
	onRangeChange: (range: BandRange) => void;
	/** 当前区间内筛选后的记事条数。 */
	listedTotal: number;
	/** 整个 band 的记事条数。 */
	bandTotal: number;
	loading?: boolean;
}): JSX.Element | null {
	const { band, buckets, eras, range, onRangeChange, listedTotal, bandTotal, loading } = props;
	const [host, setHost] = useState<HTMLElement | null>(null);
	const svgRef = useRef<SVGSVGElement | null>(null);
	const dragRef = useRef<Drag | null>(null);
	const [width, setWidth] = useState(320);
	const [preview, setPreview] = useState<BandRange | null>(null);
	const [tip, setTip] = useState<Tip | null>(null);

	const years = useMemo(() => historicalYears(band.from, band.to), [band.from, band.to]);

	// 观察器跟着宿主元素走：首帧还没有可画的年份时组件返回 null，等元素真正出现必须补装，否则宽度永远停在默认值。
	useEffect(() => {
		if (!host) return;
		const observer = new ResizeObserver((entries) => {
			const box = entries[0]?.contentRect;
			if (box && box.width > 0) setWidth(Math.max(200, box.width));
		});
		observer.observe(host);
		return () => observer.disconnect();
	}, [host]);

	const geo = useMemo(() => {
		const inner = Math.max(40, width - padX * 2);
		const perYear = inner / Math.max(1, years.length);
		// 单年柱宽低于 6px 就并成 5 年一格、低于 3px 并成 10 年一格，否则千年跨度糊成一片看不出疏密。
		const step = perYear >= 6 ? 1 : perYear >= 3 ? 5 : 10;
		// 柱高随年数长：几年的小阶段不必顶满，千年跨度才留得下刻度与缎带。
		const barsH = Math.round(clamp(60 + years.length * 0.044, 60, 104));
		const byYear = new Map<number, BandBucket>();
		for (const bucket of buckets) byYear.set(bucket.year, bucket);
		const columns: Column[] = [];
		let peak = 1;
		for (let start = 0; start < years.length; start += step) {
			const last = Math.min(start + step, years.length) - 1;
			const column: Column = {
				from: years[start],
				to: years[last],
				tier1: 0,
				tier2: 0,
				tier3: 0,
				adopted1: 0,
				adopted2: 0,
				adopted3: 0,
				deaths: 0,
				people: 0,
				total: 0,
			};
			// 没有记事的年份照样占一格：带子上的空白本身就是「这几年没史料」。
			for (let index = start; index <= last; index += 1) {
				const found = byYear.get(years[index]);
				if (!found) continue;
				column.tier1 += found.tier1;
				column.tier2 += found.tier2;
				column.tier3 += found.tier3;
				column.adopted1 += found.adopted1;
				column.adopted2 += found.adopted2;
				column.adopted3 += found.adopted3;
				column.deaths += found.deaths;
				column.people += found.people;
			}
			column.total = column.tier1 + column.tier2 + column.tier3;
			if (column.total > peak) peak = column.total;
			columns.push(column);
		}
		let labelEvery = step;
		while (labelEvery * perYear < 48) labelEvery += step;
		const ticks: Array<{ year: number; index: number }> = [];
		for (let index = 0; index < years.length; index += labelEvery) ticks.push({ year: years[index], index });
		const barsTop = ribbonH + ribbonGap;
		return {
			perYear,
			step,
			columns,
			ticks,
			barsTop,
			barsBottom: barsTop + barsH,
			height: barsTop + barsH + axisH,
			// 顶部留 8px：最高的柱子也要放得下卒年三角，不让它戳进年号缎带。
			scale: (barsH - 8) / peak,
		};
	}, [width, years, buckets]);

	const active = preview ?? range;
	function xOf(index: number) {
		return padX + index * geo.perYear;
	}
	const plotRight = padX + years.length * geo.perYear;
	const sx0 = clamp(xOf(posOf(active.from, band.from)), padX, plotRight);
	const sx1 = clamp(xOf(posOf(active.to, band.from) + 1), sx0 + 1, plotRight);

	function hitTest(clientX: number, clientY: number) {
		const svg = svgRef.current;
		if (!svg || !host || geo.columns.length === 0) return null;
		const box = svg.getBoundingClientRect();
		if (box.width <= 0) return null;
		const local = ((clientX - box.left) / box.width) * width;
		const index = clamp(Math.floor((local - padX) / geo.perYear), 0, years.length - 1);
		const hostBox = host.getBoundingClientRect();
		return {
			local,
			index,
			column: clamp(Math.floor(index / geo.step), 0, geo.columns.length - 1),
			x: clientX - hostBox.left,
			y: clientY - hostBox.top,
		};
	}

	/** 按拖动模式算候选区间：新建取两端并集、移窗整体平移并夹在 band 内、手柄只动一侧。 */
	function resolve(drag: Drag, year: number, column: Column): BandRange {
		if (drag.mode === "new") return { from: Math.min(drag.anchor.from, column.from), to: Math.max(drag.anchor.to, column.to) };
		if (drag.mode === "l") return { from: Math.min(column.from, drag.to0), to: drag.to0 };
		if (drag.mode === "r") return { from: drag.from0, to: Math.max(column.to, drag.from0) };
		const span = posOf(drag.to0, band.from) - posOf(drag.from0, band.from);
		const shift = posOf(year, band.from) - posOf(drag.anchorYear, band.from);
		const start = clamp(posOf(drag.from0, band.from) + shift, 0, Math.max(0, years.length - 1 - span));
		return { from: years[start], to: years[start + span] };
	}

	function beginDrag(mode: DragMode, event: ReactPointerEvent<SVGElement>) {
		const hit = hitTest(event.clientX, event.clientY);
		if (!hit) return;
		const anchor = geo.columns[hit.column];
		if (!anchor) return;
		dragRef.current = { mode, anchor, anchorYear: years[hit.index], from0: active.from, to0: active.to, moved: 0, next: null };
		// 捕获始终交给 svg：手柄是子元素，捕获在它身上会在重渲染后被丢掉、拖动半路断掉。
		svgRef.current?.setPointerCapture(event.pointerId);
		setTip(null);
		event.preventDefault();
	}

	function onPointerDown(event: ReactPointerEvent<SVGSVGElement>) {
		if (dragRef.current) return;
		const hit = hitTest(event.clientX, event.clientY);
		if (!hit) return;
		const nearLeft = Math.abs(hit.local - sx0) <= handleHit;
		const nearRight = Math.abs(hit.local - sx1) <= handleHit;
		const mode: DragMode = nearLeft ? "l" : nearRight ? "r" : hit.local > sx0 && hit.local < sx1 ? "move" : "new";
		beginDrag(mode, event);
	}

	function onPointerMove(event: ReactPointerEvent<SVGSVGElement>) {
		const hit = hitTest(event.clientX, event.clientY);
		if (!hit) return;
		const drag = dragRef.current;
		if (!drag) {
			setTip({ column: hit.column, x: hit.x, y: hit.y });
			return;
		}
		const column = geo.columns[hit.column];
		if (!column) return;
		const year = years[hit.index];
		drag.moved = Math.max(drag.moved, Math.abs(posOf(year, band.from) - posOf(drag.anchorYear, band.from)));
		drag.next = resolve(drag, year, column);
		// 拖动中只换本地区间重画带子；松手才回写一次，否则每移一像素都要重取整段史料。
		setPreview(drag.next);
	}

	function onPointerUp(event: ReactPointerEvent<SVGSVGElement>) {
		const drag = dragRef.current;
		dragRef.current = null;
		if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
		setPreview(null);
		if (!drag) return;
		const picked = drag.next ?? (drag.mode === "new" ? { from: drag.anchor.from, to: drag.anchor.to } : { from: drag.from0, to: drag.to0 });
		if (picked.from !== range.from || picked.to !== range.to) onRangeChange(picked);
	}

	function onPointerCancel() {
		dragRef.current = null;
		setPreview(null);
		setTip(null);
	}

	function onEraPointerDown(era: BandEra, event: ReactPointerEvent<SVGRectElement>) {
		// 年号是「跳到那几年」的捷径，按下即整段选中，不能再在同一处触发刷选拖动。
		event.stopPropagation();
		const from = Math.max(era.from, band.from);
		const to = Math.min(era.to, band.to);
		if (from <= to) onRangeChange({ from, to });
	}

	function renderColumn(column: Column) {
		const x0 = xOf(posOf(column.from, band.from));
		const x1 = xOf(posOf(column.to, band.from) + 1);
		const barW = Math.max(1, x1 - x0 - 1);
		const x = x0 + (x1 - x0 - barW) / 2;
		const segments: Array<[number, number]> = [
			[column.adopted1, adoptedOpacity[0]],
			[column.adopted2, adoptedOpacity[1]],
			[column.adopted3, adoptedOpacity[2]],
			[Math.max(0, column.tier1 - column.adopted1), pendingOpacity[0]],
			[Math.max(0, column.tier2 - column.adopted2), pendingOpacity[1]],
			[Math.max(0, column.tier3 - column.adopted3), pendingOpacity[2]],
		];
		let bottom = geo.barsBottom;
		const rects = segments.map(([value, opacity], order) => {
			if (value <= 0) return null;
			const y = Math.max(geo.barsTop, bottom - Math.max(1, value * geo.scale));
			const height = bottom - y;
			bottom = y;
			return <rect key={order} x={x} y={y} width={barW} height={height} fill="var(--primary)" fillOpacity={opacity} />;
		});
		const cx = x + barW / 2;
		return (
			<g key={`${column.from}-${column.to}`}>
				{rects}
				{column.deaths > 0 && <path d={`M${cx - 2.4} ${bottom - 1.2}h4.8l-2.4 -4.4z`} fill="var(--chart-2)" />}
			</g>
		);
	}

	if (years.length === 0 || geo.columns.length === 0) return null;

	const brushed = range.from !== band.from || range.to !== band.to;
	const tipColumn = tip ? geo.columns[tip.column] : undefined;
	const tipEra = tipColumn ? eras.find((era) => era.from <= tipColumn.to && era.to >= tipColumn.from) : undefined;
	const tipLeft = tip ? clamp(tip.x + 12, 0, Math.max(0, width - tipWidth)) : 0;
	const tipTop = tip ? clamp(tip.y - 8, 0, Math.max(0, geo.height - tipHeight)) : 0;
	const handles: Array<{ edge: DragMode; at: number }> = [
		{ edge: "l", at: sx0 },
		{ edge: "r", at: sx1 },
	];
	const ariaLabel = `记事密度带：${yearText(band.from)} 至 ${yearText(band.to)} 共 ${bandTotal} 条史料记事，当前区间 ${yearText(active.from)} 至 ${yearText(active.to)} 内 ${listedTotal} 条。在带子上按住拖动可缩小年份区间，拖动两侧手柄调整边界，上方年号可直接选中该年号。`;

	return (
		<div ref={setHost} className="relative flex flex-col gap-1">
			<div className="flex flex-wrap items-center justify-between gap-1.5">
				<p className="text-[11px] leading-snug text-muted-foreground">
					<span className="text-foreground">
						区间 {shortYear(active.from)}—{shortYear(active.to)}
					</span>
					{" · "}
					{listedTotal} 条／全段 {bandTotal} 条
					{brushed ? "" : " · 未刷选"}
					{loading ? " · 正在取记事" : ""}
				</p>
				<Button size="xs" variant="ghost" onClick={() => onRangeChange({ from: band.from, to: band.to })}>
					整段
				</Button>
			</div>
			<svg
				ref={svgRef}
				viewBox={`0 0 ${width} ${geo.height}`}
				width={width}
				height={geo.height}
				role="img"
				aria-label={ariaLabel}
				className={`block touch-none select-none ${loading ? "opacity-60" : ""}`}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={onPointerCancel}
				onPointerLeave={() => setTip(null)}
			>
				<rect x={0} y={0} width={width} height={geo.height} fill="var(--surface)" className="cursor-crosshair" />
				{eras.map((era) => {
					if (!Number.isFinite(era.from) || !Number.isFinite(era.to) || era.to < era.from) return null;
					const from = Math.max(era.from, band.from);
					const to = Math.min(era.to, band.to);
					if (from > to) return null;
					const x0 = xOf(posOf(from, band.from));
					const x1 = xOf(posOf(to, band.from) + 1);
					const inside = to >= active.from && from <= active.to;
					return (
						<g key={`${era.era}-${era.from}`}>
							<rect
								x={x0}
								y={0}
								width={Math.max(1, x1 - x0 - 1)}
								height={ribbonH}
								rx={2}
								fill="var(--primary)"
								fillOpacity={inside ? 0.3 : 0.08}
								className="cursor-pointer"
								onPointerDown={(event) => onEraPointerDown(era, event)}
							>
								<title>{`${era.era} ${shortYear(era.from)}—${shortYear(era.to)}`}</title>
							</rect>
							{x1 - x0 > 46 && (
								<text x={x0 + 3} y={ribbonH - 3} fontSize={10} fill={inside ? "var(--foreground)" : "var(--muted-foreground)"} pointerEvents="none">
									{era.era}
								</text>
							)}
						</g>
					);
				})}
				{geo.ticks.map((tick) => (
					<g key={`tick-${tick.year}`}>
						<line x1={xOf(tick.index)} y1={geo.barsTop} x2={xOf(tick.index)} y2={geo.barsBottom} stroke="var(--border)" />
						<text x={clamp(xOf(tick.index) + 2, padX, width - 30)} y={geo.height - 3} fontSize={10} fill="var(--muted-foreground)" pointerEvents="none">
							{shortYear(tick.year)}
						</text>
					</g>
				))}
				{geo.columns.map(renderColumn)}
				{sx0 > padX + 0.5 && <rect x={padX} y={0} width={sx0 - padX} height={geo.barsBottom} fill="var(--surface)" fillOpacity={0.72} pointerEvents="none" />}
				{sx1 < plotRight - 0.5 && (
					<rect x={sx1} y={0} width={Math.max(0, plotRight - sx1)} height={geo.barsBottom} fill="var(--surface)" fillOpacity={0.72} pointerEvents="none" />
				)}
				<rect
					x={sx0}
					y={geo.barsTop - 1}
					width={Math.max(1.5, sx1 - sx0)}
					height={geo.barsBottom - geo.barsTop + 2}
					fill="none"
					stroke="var(--primary)"
					strokeWidth={1.5}
					pointerEvents="none"
				/>
				{handles.map((handle) => (
					<rect
						key={handle.edge}
						x={handle.at - handleW / 2}
						y={geo.barsTop - 3}
						width={handleW}
						height={geo.barsBottom - geo.barsTop + 6}
						rx={2}
						fill="var(--primary)"
						fillOpacity={0.85}
						className="cursor-ew-resize"
						onPointerDown={(event) => beginDrag(handle.edge, event)}
					>
						<title>{handle.edge === "l" ? "拖动调整区间左界" : "拖动调整区间右界"}</title>
					</rect>
				))}
			</svg>
			{tipColumn && (
				<div
					role="tooltip"
					className="pointer-events-none absolute z-10 rounded-sm border border-border bg-surface px-2 py-1.5 text-[11px] leading-snug text-muted-foreground shadow-md"
					style={{ left: tipLeft, top: tipTop, width: tipWidth }}
				>
					<p className="text-foreground">
						{yearText(tipColumn.from)}
						{tipColumn.to > tipColumn.from ? `—${yearText(tipColumn.to)}` : ""}
						{tipEra ? ` · ${tipEra.era}` : " · 年号待补"}
					</p>
					<p>
						记事 <span className="text-foreground">{tipColumn.total}</span> 条：品性 {tipColumn.tier1} · 行动 {tipColumn.tier2} · 事务 {tipColumn.tier3}
					</p>
					<p>
						已采用 {tipColumn.adopted1 + tipColumn.adopted2 + tipColumn.adopted3}（{tipColumn.adopted1}/{tipColumn.adopted2}/{tipColumn.adopted3}）· 卒 {tipColumn.deaths} 条 · 人物{" "}
						{tipColumn.people} 位
					</p>
				</div>
			)}
		</div>
	);
}
