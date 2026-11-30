"use client";

import { useMemo, useState, type JSX } from "react";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export type RailPerson = {
	/** 显示用简体名。 */
	name: string;
	/** 「待建」只按这里判断，不按名字比对：名字来自记事抽取，写法可能与档案不一致，建档了才会有 id。 */
	characterId: string | null;
	selected: boolean;
	mentions: number;
	deaths: number;
	firstYear: number | null;
	lastYear: number | null;
	checkedEvents: number;
};

const collapsedCount = 18;
type SortMode = "mentions" | "year";

/** 历史纪年：公元前为负、没有公元 0 年，所以只要补「前」字。 */
function yearText(year: number) {
	return year < 0 ? `前${-year}` : `${year}`;
}

function spanText(person: RailPerson) {
	if (person.firstYear === null) return "年份待核";
	if (person.lastYear === null || person.lastYear === person.firstYear) return yearText(person.firstYear);
	return `${yearText(person.firstYear)}–${yearText(person.lastYear)}`;
}

/** 首现年代为空的多是索引还没定年的零散人名，垫到最大值才能排到最后、不打断「按年代读人」。 */
function yearRank(year: number | null) {
	return year ?? Number.MAX_SAFE_INTEGER;
}

export function PersonRail({
	persons,
	focus,
	onFocusChange,
	hidden,
	total,
	loading = false,
}: {
	persons: RailPerson[];
	focus: string | null;
	onFocusChange: (name: string | null) => void;
	hidden: number;
	total: number;
	loading?: boolean;
}): JSX.Element | null {
	const [sort, setSort] = useState<SortMode>("mentions");
	const [expanded, setExpanded] = useState(false);

	const sorted = useMemo(() => {
		const compare =
			sort === "mentions"
				? (a: RailPerson, b: RailPerson) => b.mentions - a.mentions || a.name.localeCompare(b.name, "zh")
				: (a: RailPerson, b: RailPerson) => yearRank(a.firstYear) - yearRank(b.firstYear) || b.mentions - a.mentions;
		return [...persons].sort(compare);
	}, [persons, sort]);

	const pending = persons.filter((person) => !person.characterId).length;
	const visible = expanded ? sorted : sorted.slice(0, collapsedCount);

	if (persons.length === 0) {
		if (loading) {
			return (
				<div className="flex flex-col gap-1.5">
					<Skeleton className="h-7" />
					<Skeleton className="h-7" />
				</div>
			);
		}
		return <p className="text-[11.5px] leading-relaxed text-muted-foreground">该区间没有带出人物，试试放宽区间或显示事务性记事。</p>;
	}

	return (
		<section className="flex flex-col gap-1.5">
			<div className="flex flex-wrap items-center justify-between gap-1.5">
				<p className="text-[11px] text-muted-foreground">
					区间内 <span className="text-foreground">{persons.length}</span> 人 · 待建 <span className="text-warning">{pending}</span> 位
					{hidden > 0 && <> · 另有 {hidden} 位未列出</>}
				</p>
				<div className="flex items-center gap-1">
					<Button size="xs" variant={sort === "mentions" ? "secondary" : "ghost"} onClick={() => setSort("mentions")}>
						按出现次数
					</Button>
					<Button size="xs" variant={sort === "year" ? "secondary" : "ghost"} onClick={() => setSort("year")}>
						按首现年代
					</Button>
				</div>
			</div>
			<p className="text-[11px] leading-relaxed text-muted-foreground">
				{total} 条记事里去重带出。点人名即反查：事件列表只留这个人出现的记事，再点一次取消。
			</p>

			{/* 面板本身已在滚动，这里再限高滚动，人物多时不把人轨挤出视野。 */}
			<ul className="flex max-h-[320px] flex-col gap-1 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]">
				{visible.map((person) => {
					const isFocus = focus === person.name;
					return (
						<li
							key={person.name}
							className={`flex items-center gap-1 rounded-sm border px-1.5 py-1 ${isFocus ? "border-primary bg-surface" : "border-border bg-surface"}`}
						>
							<button
								type="button"
								aria-pressed={isFocus}
								onClick={() => onFocusChange(isFocus ? null : person.name)}
								className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px] text-foreground"
							>
								{person.selected && (
									<>
										<span className="size-1.5 shrink-0 rounded-full bg-primary" />
										<span className="sr-only">已在人物步骤勾选</span>
									</>
								)}
								<span className="truncate">{person.name}</span>
								{!person.characterId && (
									<Badge variant="warning" className="h-4 shrink-0 px-1">
										待建
									</Badge>
								)}
								{isFocus && (
									<Badge className="h-4 shrink-0 px-1">
										反查中
									</Badge>
								)}
								<span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
									{person.checkedEvents > 0 && <span>勾 {person.checkedEvents}</span>}
									{person.deaths > 0 && <span className="text-warning">卒 {person.deaths}</span>}
									<span>{spanText(person)}</span>
									<span className="text-foreground">{person.mentions} 条</span>
								</span>
							</button>
							{isFocus && (
								<Button size="icon-xs" variant="ghost" aria-label={`取消反查 ${person.name}`} onClick={() => onFocusChange(null)}>
									<X size={12} />
								</Button>
							)}
						</li>
					);
				})}
			</ul>

			<div className="flex flex-wrap items-center justify-between gap-1.5">
				{sorted.length > collapsedCount ? (
					<Button size="xs" variant="ghost" onClick={() => setExpanded((current) => !current)}>
						{expanded ? "收起" : `显示全部 ${sorted.length} 位`}
					</Button>
				) : (
					<span />
				)}
				{loading && <Skeleton className="h-7" />}
			</div>
		</section>
	);
}
