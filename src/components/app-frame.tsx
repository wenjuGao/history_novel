"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, LibraryBig, Menu, PanelLeftClose, PanelLeftOpen, ScrollText, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/theme-toggle";
import { Toaster } from "@/components/ui/sonner";

const items: Array<{ href: string; label: string; icon: typeof BookOpen }> = [
	{ href: "/", label: "我的作品", icon: BookOpen },
	{ href: "/corpus", label: "史料", icon: LibraryBig },
	{ href: "/ai-logs", label: "AI 调用日志", icon: ScrollText },
];

/** 全局框架：作品内导航由作品路由布局自带。 */
export function AppFrame({ children }: { children: ReactNode }) {
	const pathname = usePathname();
	const wide = useMediaQuery("(min-width: 1280px)");
	const [collapsed, setCollapsed] = useState(false);
	const [menuOpen, setMenuOpen] = useState(false);
	const iconOnly = collapsed || !wide;

	function navigation(compact: boolean, mobile = false) {
		return (
			<nav aria-label="主导航" className={cn("flex min-h-0 w-full flex-1 flex-col gap-3 overflow-hidden bg-sidebar px-2 py-4", !mobile && "h-full border-r border-border")}>
				{!mobile && (
					<div className={cn("flex min-w-0 items-center gap-2 px-1", compact && "justify-center px-0")}>
						<span className="grid size-8 shrink-0 place-items-center rounded-sm bg-primary font-serif text-[15px] text-primary-foreground">
							史
						</span>
						{!compact && (
							<span className="min-w-0 truncate whitespace-nowrap font-serif text-[15px] tracking-[0.18em] text-foreground">
								史稿
							</span>
						)}
					</div>
				)}

				<ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden">
					{items.map((item) => {
						const active = pathname === item.href;
						return (
							<li key={item.href}>
								<Tooltip>
									<TooltipTrigger asChild>
										<Link
											href={item.href}
											onClick={mobile ? () => setMenuOpen(false) : undefined}
											aria-current={active ? "page" : undefined}
											className={cn(
												"flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left transition-colors",
												compact && "h-11 justify-center px-0",
												active
													? "bg-primary/10 font-medium text-primary ring-1 ring-primary/25 ring-inset"
													: "text-muted-foreground hover:bg-muted hover:text-foreground",
											)}
										>
											<item.icon size={17} strokeWidth={1.8} className="shrink-0" />
											<span className={cn("truncate text-[13px]", compact && "sr-only")}>{item.label}</span>
										</Link>
									</TooltipTrigger>
									<TooltipContent side="right" hidden={!compact}>
										{item.label}
									</TooltipContent>
								</Tooltip>
							</li>
						);
					})}
				</ul>

				<Tooltip>
					<TooltipTrigger asChild>
						<Link href="/models" aria-current={pathname === "/models" ? "page" : undefined}
							onClick={mobile ? () => setMenuOpen(false) : undefined}
							className={cn("flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-[13px] transition-colors",
								compact && "h-11 justify-center px-0",
								pathname === "/models" ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
							<Settings2 size={17} strokeWidth={1.8} />
							<span className={cn(compact && "sr-only")}>设置</span>
						</Link>
					</TooltipTrigger>
					<TooltipContent side="right" hidden={!compact}>设置</TooltipContent>
				</Tooltip>
				<div className={cn("flex shrink-0 items-center gap-1.5 border-t border-border pt-3", compact && "flex-col")}>
					{wide && !mobile && (
						<Button
							variant="ghost"
							size={compact ? "icon-lg" : "sm"}
							className={cn(compact ? "w-full justify-center" : "flex-1 justify-start gap-2")}
							onClick={() => setCollapsed((current) => !current)}
							aria-pressed={compact}
						>
							{compact ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
							{compact ? <span className="sr-only">展开侧栏</span> : <span>收起侧栏</span>}
						</Button>
					)}
					<ThemeToggle />
				</div>
			</nav>
		);
	}

	return (
		<TooltipProvider>
			<div className={cn(
				"grid h-dvh grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background text-foreground md:grid-cols-[var(--rail-w)_minmax(0,1fr)] md:grid-rows-1",
				iconOnly ? "[--rail-w:4rem]" : "[--rail-w:13.75rem]",
			)}>
				<header className="flex items-center gap-2 border-b border-border bg-sidebar px-3 pt-[env(safe-area-inset-top)] md:hidden">
					<Sheet open={menuOpen} onOpenChange={setMenuOpen}>
						<SheetTrigger asChild>
							<Button type="button" size="icon-lg" variant="ghost" aria-label="打开菜单" className="my-1.5">
								<Menu aria-hidden="true" />
							</Button>
						</SheetTrigger>
						<SheetContent side="left" aria-describedby={undefined} className="w-[min(18rem,85vw)] gap-0 bg-sidebar">
							<SheetHeader><SheetTitle>史稿</SheetTitle></SheetHeader>
							{navigation(false, true)}
						</SheetContent>
					</Sheet>
					<span className="font-serif text-base">史稿</span>
				</header>
				<div className="hidden min-h-0 md:block">{navigation(iconOnly)}</div>
				<main className="min-h-0 min-w-0 overflow-hidden">{children}</main>
			</div>

			<Toaster position="bottom-right" richColors closeButton />
		</TooltipProvider>
	);
}
