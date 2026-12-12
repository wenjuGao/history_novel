import catalog from "../../data/catalog/history-timeline.json";
import { astronomicalToHistorical, historicalToAstronomical } from "./history-time";

type RecordRow = [name: string, start: number, end: number];
type Polity = {
	name: string;
	years: [number, number];
	rulers?: RecordRow[];
	eras?: RecordRow[];
};

export type TimelineWindow = { start: number; length: number };
export type TimelineBar = { name: string; polity: string; start: number; end: number };

function timelineBar(polity: string, [name, start, end]: RecordRow): TimelineBar {
	return { name, polity, start: historicalToAstronomical(start), end: historicalToAstronomical(end) };
}

const polities: Polity[] = catalog.polities as Polity[];
export const dynasties = polities.map(({ name, years: [start, end] }) => timelineBar(name, [name, start, end]));
export const rulers = polities.flatMap(({ name, rulers = [] }) => rulers.map((row) => timelineBar(name, row)));
export const eras = polities.flatMap(({ name, eras = [] }) => eras.map((row) => timelineBar(name, row)));
export const timelineSources = catalog.sources;
export const firstTimelineYear = Math.min(...dynasties.map(({ start }) => start));
export const lastTimelineYear = Math.max(...dynasties.map(({ end }) => end));
export const fullTimeline = { start: firstTimelineYear, length: lastTimelineYear - firstTimelineYear + 1 };

export function timelineYear(year: number) {
	const historical = astronomicalToHistorical(year);
	return historical < 0 ? `前${-historical}年` : `${historical}年`;
}

export function timelineWindow(center: number, length: number): TimelineWindow {
	const span = Math.max(1, Math.min(fullTimeline.length, Math.round(length)));
	const start = Math.floor(center) - Math.floor((span - 1) / 2);
	return { start: Math.max(firstTimelineYear, Math.min(start, lastTimelineYear - span + 1)), length: span };
}

export function selectedYears(from: string, to: string) {
	const years = [Number(from), Number(to)];
	if (years.some((year) => !Number.isInteger(year) || year === 0 || Math.abs(year) > 10000)) return null;
	const [start, end] = years.map(historicalToAstronomical);
	return start <= end ? { start, end } : null;
}

export function scopeWindow(from: string, to: string) {
	const selected = selectedYears(from, to);
	if (!selected) return null;
	const { start, end } = selected;
	if (end < firstTimelineYear || start > lastTimelineYear) return null;
	const clippedStart = Math.max(start, firstTimelineYear);
	const clippedEnd = Math.min(end, lastTimelineYear);
	const length = clippedEnd - clippedStart + 1;
	return timelineWindow((clippedStart + clippedEnd) / 2, Math.max(12, length + 2 * Math.ceil(length / 10)));
}

// 交接或改元发生在同一年时，两条记录都占用该年的位置。
export function packTimelineRows(bars: TimelineBar[], start: number, end: number): TimelineBar[][] {
	const rows: TimelineBar[][] = [];
	const visible = bars.filter((bar) => bar.start <= end && bar.end >= start);
	visible.sort((a, b) => a.start - b.start || a.end - b.end);
	for (const bar of visible) {
		const row = rows.find((row) => row[row.length - 1].end < bar.start);
		if (row) row.push(bar);
		else rows.push([bar]);
	}
	return rows;
}
