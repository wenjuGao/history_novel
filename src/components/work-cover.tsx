import Image from "next/image";
import { cn } from "@/lib/utils";

/** 作品封面：有生成封面时显示图片，否则回退到「史稿 / 书名 / 稿印」排版封面。 */
export function WorkCover({ projectId, coverId, name, className, compact = false }: {
	projectId: string;
	coverId: number | null;
	name: string;
	className?: string;
	compact?: boolean;
}) {
	const copper = name.length % 2 === 0;
	return (
		<span className={cn(
			"relative block aspect-[2/3] shrink-0 overflow-hidden rounded-[5px] bg-surface-sunken shadow-[0_10px_16px_-10px_rgba(20,30,28,0.5),0_0_0_1px_rgba(20,30,28,0.08)]",
			className,
		)}>
			{coverId ? (
				<>
					<Image src={`/api/projects/${projectId}/book-design?cover=${coverId}`} alt="" fill unoptimized className="object-cover" />
					<span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-[9%] bg-gradient-to-r from-black/35 via-white/10 to-transparent" />
				</>
			) : (
				<span className={cn(
					"absolute inset-0 flex flex-col items-center justify-center text-center text-[#f6f1e3]",
					copper
						? "bg-[radial-gradient(120%_90%_at_50%_0%,rgba(255,255,255,0.14),transparent_55%),linear-gradient(165deg,#7a4a2e_0%,#5d3722_60%,#43261a_100%)]"
						: "bg-[radial-gradient(120%_90%_at_50%_0%,rgba(255,255,255,0.12),transparent_55%),linear-gradient(165deg,#3d4a44_0%,#28332f_60%,#1b2321_100%)]",
				)}>
					<span aria-hidden="true" className="pointer-events-none absolute inset-[7%] rounded-[3px] border border-[#f6f1e3]/25" />
					{!compact && <span className="font-serif text-[9px] tracking-[0.34em] opacity-70">史稿</span>}
					<span className={cn(
						"break-all px-1 font-serif font-semibold tracking-[0.08em]",
						compact ? "text-[7px] leading-tight tracking-[0.02em]" : "text-[19px] leading-[1.35] tracking-[0.14em]",
					)}>
						{name}
					</span>
					{!compact && <span className="absolute right-[12%] bottom-[9%] grid size-5 place-items-center rounded-[3px] border border-[#f6f1e3]/55 font-serif text-[9px] opacity-85">稿</span>}
				</span>
			)}
		</span>
	);
}
