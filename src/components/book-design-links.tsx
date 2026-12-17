"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookImage, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";

const actions = [
	{ slug: "title", label: "修改书名", icon: PencilLine },
	{ slug: "cover", label: "封面设计", icon: BookImage },
];

export function BookDesignLinks({ projectId }: { projectId: string }) {
	const pathname = usePathname();
	return (
		<div className="flex flex-wrap items-center gap-2" role="group" aria-label="书名与封面">
			{actions.map(({ slug, label, icon: Icon }) => {
				const href = `/projects/${projectId}/setup/${slug}`;
				const active = pathname === href;
				return (
					<Button key={slug} asChild variant={active ? "secondary" : "outline"} size="sm">
						<Link href={href} aria-current={active ? "page" : undefined}>
							<Icon aria-hidden="true" />{label}
						</Link>
					</Button>
				);
			})}
		</div>
	);
}
