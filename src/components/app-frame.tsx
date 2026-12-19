"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Check, LibraryBig, Menu, PanelLeftClose, PanelLeftOpen, PanelTop, ScrollText, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/theme-toggle";
import { Toaster } from "@/components/ui/sonner";

const items: Array<{ href: string; label: string; icon: typeof BookOpen }> = [
	{ href: "/", label: "我的作品", icon: BookOpen },
	{ href: "/corpus", label: "史料", icon: LibraryBig },
	{ href: "/ai-logs", label: "AI 调用日志", icon: ScrollText },
];

type NavMode = "sidebar" | "rail" | "top";

const navModeKey = "app-nav-mode";

const navModes: Array<{ value: NavMode; label: string; desc: string }> = [
	{ value: "sidebar", label: "侧栏展开", desc: "完整文字菜单，232 px" },
	{ value: "rail", label: "图标栏", desc: "仅图标，为正文让出宽度" },
	{ value: "top", label: "顶部导航", desc: "横向菜单，释放左右空间" },
];

function readNavMode(): NavMode {
	try {
		const stored = localStorage.getItem(navModeKey);
		if (stored === "sidebar" || stored === "rail" || stored === "top") return stored;
	} catch {
		// 本机存储不可用时退回默认侧栏。
	}
	return "sidebar";
}

function ModeThumb({ mode }: { mode: NavMode }) {
	return (
		<span className={cn("flex size-9 shrink-0 overflow-hidden rounded-[5px] border border-border bg-background", mode === "top" ? "flex-col" : "flex-row")}>
			<span className={cn(
				"border-primary/40 bg-primary/20",
				mode === "sidebar" && "w-3 border-r",
				mode === "rail" && "w-1.5 border-r",
				mode === "top" && "h-2 w-full border-b",
			)} />
			<span className="flex flex-1 items-center justify-center">
				<span className="h-1 w-2.5 rounded-full bg-border" />
			</span>
		</span>
	);
}

/**
 * 全局框架：布局由 CSS 断点决定——md（≥768px）展示侧栏 / 图标栏 / 顶部导航，小屏使用抽屉。
 * 导航模式在挂载后读取本地偏好，避免 SSR 与水合结果不一致。
 */
export function AppFrame({ children }: { children: ReactNode }) {
	const pathname = usePathname();
	const [navMode, setNavMode] = useState<NavMode>("sidebar");
	const [modeOpen, setModeOpen] = useState(false);
	const [menuOpen, setMenuOpen] = useState(false);

	useEffect(() => {
		const next = readNavMode();
		if (next !== "sidebar") setNavMode(next);
	}, []);

	function chooseMode(next: NavMode) {
		setNavMode(next);
		setModeOpen(false);
		try {
			localStorage.setItem(navModeKey, next);
		} catch {
			// 忽略存储不可用。
		}
	}

	function modeSwitch(align: "start" | "end", side: "bottom" | "right", icon: ReactNode, label: string) {
		return (
			<Popover open={modeOpen} onOpenChange={setModeOpen}>
				<PopoverTrigger asChild>
					<Button type="button" variant="ghost" size="icon-sm" title={label} aria-label={label} aria-haspopup="dialog" className="text-muted-foreground">
						{icon}
					</Button>
				</PopoverTrigger>
				<PopoverContent align={align} side={side} sideOffset={8} className="w-[296px] gap-1 rounded-xl p-3 shadow-lg">
					<div className="flex items-baseline justify-between px-1 pb-2">
						<strong className="text-[13px] font-medium">导航模式</strong>
						<span className="text-[11px] text-muted-foreground">仅电脑端 · 自动记住</span>
					</div>
					{navModes.map((mode) => {
						const active = navMode === mode.value;
						return (
							<button
								key={mode.value}
								type="button"
								role="menuitemradio"
								aria-checked={active}
								onClick={() => chooseMode(mode.value)}
								className={cn(
									"flex w-full items-center gap-3 rounded-lg border px-2 py-2 text-left transition-colors",
									active ? "border-primary/35 bg-primary/5" : "border-transparent hover:bg-muted",
								)}
							>
								<ModeThumb mode={mode.value} />
								<span className="flex min-w-0 flex-1 flex-col">
									<strong className="text-[13px] font-medium text-foreground">{mode.label}</strong>
									<small className="text-[11.5px] text-muted-foreground">{mode.desc}</small>
								</span>
								<Check size={15} className={cn("shrink-0 text-primary", active ? "opacity-100" : "opacity-0")} aria-hidden="true" />
							</button>
						);
					})}
					<p className="px-1 pt-2 text-[11px] leading-relaxed text-muted-foreground">选择后立即生效，刷新页面仍保持上次的模式。</p>
				</PopoverContent>
			</Popover>
		);
	}

	function navigation(compact: boolean, mobile = false) {
		return (
			<nav aria-label="主导航" className={cn("flex min-h-0 w-full flex-1 flex-col gap-3 overflow-hidden bg-sidebar px-2 py-4", !mobile && "h-full border-r border-border")}>
				{!mobile && (
					<div className={cn("flex min-w-0 items-center gap-2 px-1", compact && "justify-center px-0")}>
						<Link href="/" className="flex min-w-0 items-center gap-2" aria-label="史稿首页">
							<span className="grid size-8 shrink-0 place-items-center rounded-sm bg-primary font-serif text-[15px] text-primary-foreground">
								史
							</span>
							{!compact && (
								<span className="min-w-0 truncate whitespace-nowrap font-serif text-[15px] tracking-[0.18em] text-foreground">
									史稿
								</span>
							)}
						</Link>
						{!compact && (
							<span className="ml-auto">
								{modeSwitch("end", "bottom", <PanelLeftClose size={15} aria-hidden="true" />, "切换导航模式")}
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
					<ThemeToggle />
					{!mobile && compact && modeSwitch("start", "right", <PanelLeftOpen size={15} aria-hidden="true" />, "切换导航模式")}
				</div>
			</nav>
		);
	}

	function topNavigation() {
		const links = [...items, { href: "/models", label: "设置", icon: Settings2 }];
		return (
			<header className="hidden h-12 shrink-0 items-center gap-3 border-b border-border bg-sidebar px-4 md:flex">
				<Link href="/" className="flex items-center gap-2" aria-label="史稿首页">
					<span className="grid size-7 shrink-0 place-items-center rounded-sm bg-primary font-serif text-[14px] text-primary-foreground">史</span>
					<span className="font-serif text-[15px] tracking-[0.18em] text-foreground">史稿</span>
				</Link>
				<nav aria-label="主导航" className="ml-3 flex min-w-0 flex-1 items-center gap-1">
					{links.map((item) => {
						const active = pathname === item.href;
						return (
							<Link
								key={item.href}
								href={item.href}
								aria-current={active ? "page" : undefined}
								className={cn(
									"inline-flex h-8 items-center gap-1.5 rounded-sm px-2.5 text-[13px] transition-colors",
									active
										? "bg-primary/10 font-medium text-primary ring-1 ring-primary/25 ring-inset"
										: "text-muted-foreground hover:bg-muted hover:text-foreground",
								)}
							>
								<item.icon size={15} strokeWidth={1.8} className="shrink-0" />
								<span className="truncate">{item.label}</span>
							</Link>
						);
					})}
				</nav>
				<div className="flex shrink-0 items-center gap-1.5">
					<ThemeToggle />
					<span className="h-4 w-px bg-border" aria-hidden="true" />
					{modeSwitch("end", "bottom", <PanelTop size={15} aria-hidden="true" />, "切换导航模式")}
				</div>
			</header>
		);
	}

	return (
		<TooltipProvider>
			<div className={cn(
				"grid h-dvh grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background text-foreground",
				navMode !== "top" && "md:grid-cols-[var(--rail-w)_minmax(0,1fr)] md:grid-rows-1",
				navMode === "rail" ? "[--rail-w:4rem]" : "[--rail-w:13.75rem]",
			)}>
				{navMode === "top" && topNavigation()}
				<header className="sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-sidebar px-3 pt-[env(safe-area-inset-top)] md:hidden">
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
				{navMode !== "top" && <div className="hidden min-h-0 md:block">{navigation(navMode === "rail")}</div>}
				<main className="min-h-0 min-w-0 overflow-hidden">{children}</main>
			</div>

			<Toaster position="bottom-right" richColors closeButton />
		</TooltipProvider>
	);
}
