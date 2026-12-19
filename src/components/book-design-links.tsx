"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookImage, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const actions = [
	{ slug: "title", label: "修改书名", icon: PencilLine },
	{ slug: "cover", label: "封面设计", icon: BookImage },
];

/** 书名与封面入口：inline（卡片 / 列表操作条）、boxed（列表行描边胶囊）、ghost（作品头部按钮）。 */
export function BookDesignLinks({ projectId, variant = "inline", className }: {
	projectId: string;
	variant?: "inline" | "boxed" | "ghost";
	className?: string;
}) {
	const pathname = usePathname();
	if (variant === "ghost") {
		return (
			<div className={cn("flex flex-wrap items-center gap-1", className)} role="group" aria-label="书名与封面">
				{actions.map(({ slug, label, icon: Icon }) => {
					const href = `/projects/${projectId}/setup/${slug}`;
					const active = pathname === href;
					return (
						<Button key={slug} asChild variant="ghost" size="sm" className={cn("text-muted-foreground", active && "bg-muted text-foreground")}>
							<Link href={href} aria-current={active ? "page" : undefined}>
								<Icon aria-hidden="true" />{label}
							</Link>
						</Button>
					);
				})}
			</div>
		);
	}
	return (
		<div className={cn("flex flex-wrap items-center gap-1", variant === "inline" && "-ml-2", className)} role="group" aria-label="书名与封面">
			{actions.map(({ slug, label, icon: Icon }) => {
				const href = `/projects/${projectId}/setup/${slug}`;
				const active = pathname === href;
				return (
					<Link
						key={slug}
						href={href}
						aria-current={active ? "page" : undefined}
						className={cn(
							"inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary",
							variant === "boxed" && "border border-border bg-surface px-2.5 hover:border-primary/40",
							active && "font-medium text-primary",
						)}
					>
						<Icon size={13} aria-hidden="true" />{label}
					</Link>
				);
			})}
		</div>
	);
}
