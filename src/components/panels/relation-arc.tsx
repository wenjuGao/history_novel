"use client";

import { useLayoutEffect, useMemo, useState, type JSX } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

export type ArcNode = {
	/** 显示用简体名，也是 edges 的 from/to 取值。 */
	name: string;
	/** 没有档案就画得出弧、写不进关系表，所以按 id 而不是按名字判断。 */
	characterId: string | null;
	selected: boolean;
	mentions: number;
	deaths: number;
	firstYear: number | null;
	lastYear: number | null;
	checkedEvents: number;
};

export type ArcEdge = {
	from: string;
	to: string;
	/** 已核定关系 / 待核线索 / 史料强共现（还没写入）。 */
	status: "adopted" | "pending" | "candidate";
	weight: number;
	label: string;
	/** 史料原文，繁体逐字。 */
	evidence: string;
	url: string;
	documentId: string | null;
	startYear: number | null;
	endYear: number | null;
	relationId: string | null;
};

type Arc = { key: string; edge: ArcEdge; x0: number; x1: number; top: number; d: string };

const padX = 20;
const baseY = 82;
const arcMax = 66;
const flatLabelH = 20;
const rotatedLabelH = flatLabelH + 26;
// 每人横轴至少 16px 才谈得上排名字；斜排要更宽的字距，所以按 30px 重新限人数。
const flatPitch = 16;
const rotatedPitch = 30;
const flatMinSlot = 34;
const tipWidth = 268;
const evidenceCut = 120;

const statusText: Record<ArcEdge["status"], string> = {
	adopted: "已核定关系",
	pending: "待核线索",
	candidate: "史料强共现",
};

const statusRank: Record<ArcEdge["status"], number> = { candidate: 0, pending: 1, adopted: 2 };

/** 弧的画法集中在这里，图例和弧本身才不会两处各写一套样式。 */
function arcStyle(status: ArcEdge["status"]) {
	if (status === "candidate") return { stroke: "var(--chart-2)", opacity: 0.6, dash: "4 3" as string | undefined };
	if (status === "pending") return { stroke: "var(--primary)", opacity: 0.38, dash: undefined };
	return { stroke: "var(--primary)", opacity: 0.85, dash: undefined };
}

function strokeWidth(edge: ArcEdge) {
	return Math.min(3, 1.1 + Math.log1p(edge.weight) * 0.35);
}

/** 关系是无向的，按名字序归并成同一个 key，同一对才不会左右各画一条。 */
function pairKey(a: string, b: string) {
	return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function yearText(year: number) {
	return year < 0 ? `前${-year}` : `${year}`;
}

function spanText(edge: ArcEdge) {
	const { startYear, endYear } = edge;
	if (startYear === null && endYear === null) return "年代待核";
	if (startYear === null) return `至 ${yearText(endYear ?? 0)}`;
	if (endYear === null || endYear === startYear) return yearText(startYear);
	return `${yearText(startYear)}–${yearText(endYear)}`;
}

function capOf(width: number, pitch: number, total: number) {
	return Math.min(total, Math.max(8, Math.floor((width - 44) / pitch) + 1));
}

/** 窄面板放不下的时候优先留「画得出弧」的人：先取关联最多的做种子，再顺着边扩，最后才用出现次数填满。 */
function pickNodes(nodes: ArcNode[], edges: ArcEdge[], cap: number): ArcNode[] {
	if (nodes.length <= cap) return nodes;
	const known = new Set(nodes.map((node) => node.name));
	const partners = new Map<string, Set<string>>();
	const link = (from: string, to: string) => {
		const set = partners.get(from) ?? new Set<string>();
		set.add(to);
		partners.set(from, set);
	};
	for (const edge of edges) {
		if (edge.from === edge.to || !known.has(edge.from) || !known.has(edge.to)) continue;
		link(edge.from, edge.to);
		link(edge.to, edge.from);
	}
	const degree = (name: string) => partners.get(name)?.size ?? 0;
	const byPull = [...nodes].sort((a, b) => degree(b.name) - degree(a.name) || b.mentions - a.mentions || a.name.localeCompare(b.name, "zh"));
	const chosen = new Set<string>();
	const linked = byPull.filter((node) => degree(node.name) > 0);
	for (const node of linked) {
		if (chosen.size >= cap) break;
		// 第一个没有邻居可选，之后只顺着已选中的边往外长，孤零零的人留到最后补。
		const touches = [...(partners.get(node.name) ?? [])].some((name) => chosen.has(name));
		if (chosen.size === 0 || touches) chosen.add(node.name);
	}
	for (const list of [linked, byPull]) {
		for (const node of list) {
			if (chosen.size >= cap) break;
			chosen.add(node.name);
		}
	}
	// 横向顺序始终是按首现年代，入选只决定「画不画」，不打乱读图的时间感。
	return nodes.filter((node) => chosen.has(node.name));
}

/** 同一对人同时给了关系和共现线索时只留最正式、共现最多的那条，无向边才不会左右各画一遍。 */
function edgeScore(edge: ArcEdge) {
	return statusRank[edge.status] * 10000 + edge.weight;
}

function buildArcs(edges: ArcEdge[], x: Map<string, number>): Arc[] {
	const best = new Map<string, ArcEdge>();
	for (const edge of edges) {
		// 端点被裁掉就说明这条弧现在画不出来，宁可少画也不把线拉到基线外。
		if (edge.from === edge.to || !x.has(edge.from) || !x.has(edge.to)) continue;
		const key = pairKey(edge.from, edge.to);
		const current = best.get(key);
		if (!current || edgeScore(current) < edgeScore(edge)) best.set(key, edge);
	}
	const arcs: Arc[] = [];
	for (const [key, edge] of best) {
		const x0 = x.get(edge.from) ?? 0;
		const x1 = x.get(edge.to) ?? 0;
		const low = Math.min(x0, x1);
		const high = Math.max(x0, x1);
		// 弧高跟着横向跨度走；强共现再压进弧带内侧一小段，读起来就是「还没进库的那一层」。
		const rise = Math.max(13, Math.min(arcMax, 13 + (high - low) * 0.4)) * (edge.status === "candidate" ? 0.55 : 1);
		arcs.push({ key, edge, x0, x1, top: baseY - rise, d: `M ${low} ${baseY} Q ${(low + high) / 2} ${baseY - rise * 2} ${high} ${baseY}` });
	}
	// 高弧先画、矮弧后画，短弧（含强共现）才点得到。
	return arcs.sort((a, b) => a.top - b.top);
}

export function RelationArc({
	nodes,
	edges,
	focus,
	onFocusChange,
	onAdopt,
	adopting,
	note,
	emptyHint,
}: {
	nodes: ArcNode[];
	edges: ArcEdge[];
	focus: string | null;
	onFocusChange: (name: string | null) => void;
	onAdopt?: (edge: ArcEdge) => void;
	adopting: string | null;
	note: string;
	emptyHint?: string;
}): JSX.Element | null {
	const [host, setHost] = useState<HTMLElement | null>(null);
	const [width, setWidth] = useState(640);
	const [hover, setHover] = useState<string | null>(null);
	const [pinned, setPinned] = useState<string | null>(null);

	// 人数上限由实测宽度决定，写死「显示 12 人」在分栏里一定挤。
	// 用回调 ref 交出宿主元素：首帧还没有人物时组件走空档分支，等到数据到达才补装观察器，否则宽度永远停在默认值。
	useLayoutEffect(() => {
		if (!host) return;
		const observer = new ResizeObserver((entries) => {
			const box = entries[0]?.contentRect;
			if (box && box.width > 0) setWidth(Math.max(200, box.width));
		});
		observer.observe(host);
		return () => observer.disconnect();
	}, [host]);

	const geo = useMemo(() => {
		const flatCap = capOf(width, flatPitch, nodes.length);
		const flatKept = pickNodes(nodes, edges, flatCap);
		const widest = flatKept.reduce((max, node) => Math.max(max, node.name.length), 1);
		const labelNeed = Math.min(60, widest * 11 + 6);
		const flatSlot = (width - padX * 2) / Math.max(1, flatKept.length);
		// 一格窄过 34px、或比最长的名字还窄，就整体斜排两行错开，绝不隔个隐藏人名。
		const rotated = flatKept.length > 1 && flatSlot < Math.max(flatMinSlot, labelNeed);
		const kept = rotated ? pickNodes(nodes, edges, capOf(width, rotatedPitch, nodes.length)) : flatKept;
		const left = rotated ? Math.min(width * 0.34, padX + labelNeed * 0.62) : padX;
		const innerW = Math.max(60, width - left - padX);
		const x = new Map<string, number>();
		kept.forEach((node, index) => {
			x.set(node.name, kept.length === 1 ? left + innerW / 2 : left + (index / (kept.length - 1)) * innerW);
		});
		return {
			kept,
			x,
			left,
			arcs: buildArcs(edges, x),
			rotated,
			dropped: nodes.length - kept.length,
			// 斜排的字从锚点往左下甩出去，按最宽的名字留高度，比横排至少多出 26px。
			height: baseY + (rotated ? Math.max(rotatedLabelH, 27 + Math.round(Math.min(5, widest) * 11 * 0.82) + 6) : flatLabelH),
		};
	}, [width, nodes, edges]);

	if (nodes.length < 2) {
		return <p ref={setHost} className="text-[11.5px] leading-relaxed text-muted-foreground">{emptyHint ?? "该区间的人物之间还没有可比较的关联。"}</p>;
	}

	const activeKey = hover ?? pinned;
	const active = geo.arcs.find((arc) => arc.key === activeKey) ?? null;
	const pinnedArc = geo.arcs.find((arc) => arc.key === pinned) ?? null;
	const counts = { adopted: 0, pending: 0, candidate: 0 };
	for (const arc of geo.arcs) counts[arc.edge.status] += 1;

	const tipW = Math.min(tipWidth, Math.max(180, width - 12));
	const tipLeft = active ? Math.max(6, Math.min(Math.max(6, width - tipW - 6), (active.x0 + active.x1) / 2 - tipW / 2)) : 0;
	const tipTop = active ? Math.max(2, Math.min(geo.height - 28, active.top - 6)) : 0;
	const ariaLabel = `关系弧图：${geo.kept.length} 位人物按首次出现的年代从左到右排列，共 ${geo.arcs.length} 条关联（已核定 ${counts.adopted}、待核 ${counts.pending}、史料强共现 ${counts.candidate}）。点人名只看这个人，点弧看史料原文。`;

	function nodeTitle(node: ArcNode) {
		return `${node.name}：出现 ${node.mentions} 条、勾选记事 ${node.checkedEvents} 条${node.deaths > 0 ? `、卒年记事 ${node.deaths} 条` : ""}${node.characterId ? "" : "、尚未建档"}`;
	}

	function missingOf(edge: ArcEdge) {
		const names = new Set<string>();
		for (const name of [edge.from, edge.to]) {
			const node = geo.kept.find((item) => item.name === name);
			if (node && node.characterId === null) names.add(name);
		}
		return [...names];
	}

	return (
		<section ref={setHost} className="relative flex flex-col gap-1 rounded-sm border border-border bg-surface px-2 py-1.5">
			<div className="flex flex-wrap items-center justify-between gap-1.5">
				<p className="text-[11px] leading-snug text-muted-foreground">
					<span className="font-medium text-foreground">关系弧图</span> · 横向按首次出现的年代排，弧把同一处史料里一起带到的人连起来
					{focus && <> · 只看 <span className="text-foreground">{focus}</span></>}
				</p>
				{pinnedArc && (
					<Button size="xs" variant="ghost" onClick={() => setPinned(null)}>
						取消选中
					</Button>
				)}
			</div>

			<div className="relative">
				<svg viewBox={`0 0 ${width} ${geo.height}`} width="100%" height={geo.height} role="img" aria-label={ariaLabel} className="block select-none">
					<line x1={Math.max(2, geo.left - 12)} y1={baseY} x2={width - 8} y2={baseY} stroke="var(--border)" />
					{geo.arcs.map((arc) => {
						const style = arcStyle(arc.edge.status);
						const touches = focus !== null && (arc.edge.from === focus || arc.edge.to === focus);
						const dim = focus !== null && !touches;
						const on = active?.key === arc.key;
						const opacity = dim ? style.opacity * 0.18 : on ? Math.min(1, style.opacity + 0.15) : touches ? Math.min(1, style.opacity + 0.1) : style.opacity;
						return (
							<g
								key={arc.key}
								// 弧线是不规则形状，套不进矩形按钮，只能自己可聚焦并用 Enter/Space 钉住。
								tabIndex={0}
								role="button"
								aria-label={`${arc.edge.from} 与 ${arc.edge.to}：${statusText[arc.edge.status]}，${arc.edge.label}，共现 ${arc.edge.weight} 次，年代 ${spanText(arc.edge)}`}
								className="cursor-pointer outline-none"
								onPointerEnter={() => setHover(arc.key)}
								onPointerLeave={() => setHover((current) => (current === arc.key ? null : current))}
								onFocus={() => setHover(arc.key)}
								onBlur={() => setHover((current) => (current === arc.key ? null : current))}
								onClick={() => setPinned((current) => (current === arc.key ? null : arc.key))}
								onKeyDown={(event) => {
									if (event.key !== "Enter" && event.key !== " ") return;
									event.preventDefault();
									setPinned((current) => (current === arc.key ? null : arc.key));
								}}
							>
								<path d={arc.d} fill="none" stroke="transparent" strokeWidth={12} />
								<path
									d={arc.d}
									fill="none"
									stroke={style.stroke}
									strokeOpacity={opacity}
									strokeWidth={strokeWidth(arc.edge) + (on ? 0.9 : 0)}
									strokeDasharray={style.dash}
									strokeLinecap="round"
								/>
							</g>
						);
					})}
					{geo.kept.map((node, index) => {
						const at = geo.x.get(node.name) ?? 0;
						const isFocus = focus === node.name;
						const anchorY = baseY + (geo.rotated ? (index % 2 === 0 ? 15 : 27) : 12);
						return (
							<g
								key={node.name}
								tabIndex={0}
								role="button"
								aria-pressed={isFocus}
								aria-label={nodeTitle(node)}
								className="cursor-pointer outline-none [&:focus-visible>.focusmark]:opacity-100"
								onClick={() => onFocusChange(isFocus ? null : node.name)}
								onKeyDown={(event) => {
									if (event.key !== "Enter" && event.key !== " ") return;
									event.preventDefault();
									onFocusChange(isFocus ? null : node.name);
								}}
							>
								<title>{nodeTitle(node)}</title>
								<rect className="focusmark" x={at - 14} y={baseY + 4} width={28} height={geo.rotated ? 30 : 13} rx={2} fill="var(--accent)" opacity={0} pointerEvents="none" />
								{/* 没建档的人名字下面是虚线：弧画得出，但还写不进关系表。 */}
								<line
									x1={at}
									y1={baseY - 4}
									x2={at}
									y2={baseY + 4}
									stroke={isFocus ? "var(--primary)" : "var(--line-strong)"}
									strokeWidth={1.2}
									strokeDasharray={node.characterId === null ? "2 2" : undefined}
								/>
								<circle cx={at} cy={baseY} r={Math.min(4, 1.8 + Math.log1p(node.mentions) * 0.5)} fill={node.selected ? "var(--primary)" : "var(--moss)"} fillOpacity={isFocus ? 1 : 0.85} />
								{node.deaths > 0 && <path d={`M${at - 2.4} ${baseY + 6.6}h4.8l-2.4 -3.6z`} fill="var(--chart-4)" pointerEvents="none" />}
								<text
									x={at}
									y={anchorY}
									transform={geo.rotated ? `rotate(-55 ${at} ${anchorY})` : undefined}
									textAnchor={geo.rotated ? "end" : "middle"}
									fontSize={11}
									fontWeight={isFocus ? 600 : 400}
									fill={isFocus ? "var(--primary)" : "var(--foreground)"}
									fillOpacity={focus !== null && !isFocus ? 0.45 : 1}
									pointerEvents="none"
								>
									{node.name}
								</text>
							</g>
						);
					})}
				</svg>

				{active && (
					<div
						role="tooltip"
						className="pointer-events-none absolute z-10 rounded-sm border border-border bg-surface px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground shadow-md"
						style={{
							left: tipLeft,
							top: tipTop,
							width: tipW,
							// 钉住的那条要能点里面的按钮，只有选中态放开指针事件。
							pointerEvents: active.key === pinned ? "auto" : "none",
						}}
					>
						<p className="text-foreground">
							{active.edge.from} ↔ {active.edge.to}
							<span className="ml-1 text-muted-foreground">（{statusText[active.edge.status]}）</span>
						</p>
						<p>{active.edge.label}</p>
						<p>
							共现 <span className="text-foreground">{active.edge.weight}</span> 次 · 年代 {spanText(active.edge)}
							{active.edge.relationId ? " · 已入库" : ""}
						</p>
						{active.edge.evidence && (
							<p className="mt-0.5 border-l-2 border-input pl-1.5 text-foreground">
								{active.edge.evidence.length > evidenceCut ? `${active.edge.evidence.slice(0, evidenceCut)}…` : active.edge.evidence}
							</p>
						)}
						{active.edge.url && (
							<a className="text-[11px] text-muted-foreground underline decoration-dotted underline-offset-2" href={active.edge.url} target="_blank" rel="noreferrer">
								查原文
							</a>
						)}
						{onAdopt && active.edge.status === "candidate" &&
							(() => {
								const missing = missingOf(active.edge);
								if (missing.length > 0) return <p className="mt-0.5 text-warning">需先为 {missing.join("、")} 建立人物档案</p>;
								const busy = adopting === `${active.edge.from}|${active.edge.to}`;
								return (
									<Button size="xs" className="mt-1" disabled={busy} onClick={() => onAdopt(active.edge)}>
										{busy && <LoaderCircle size={12} className="animate-spin" />} 写入待核线索
									</Button>
								);
							})()}
					</div>
				)}
			</div>

			<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
				{(["adopted", "pending", "candidate"] as const).map((status) => {
					const style = arcStyle(status);
					return (
						<span key={status} className="flex items-center gap-1">
							<svg width={22} height={8} aria-hidden className="shrink-0">
								<path d="M1 4h20" stroke={style.stroke} strokeOpacity={style.opacity} strokeWidth={1.8} strokeDasharray={style.dash} />
							</svg>
							{statusText[status]}
						</span>
					);
				})}
				{geo.dropped > 0 && <span className="text-warning">面板窄，只显示 {geo.kept.length} 位</span>}
				{focus && (
					<Button size="xs" variant="ghost" onClick={() => onFocusChange(null)}>
						取消只看
					</Button>
				)}
			</div>
			{note && <p className="text-[11px] leading-snug text-muted-foreground">{note}</p>}
		</section>
	);
}
