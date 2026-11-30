"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Theme = "light" | "dark";

function applyTheme(theme: Theme) {
	document.documentElement.classList.toggle("dark", theme === "dark");
	window.localStorage.setItem("theme", theme);
}

export function ThemeToggle() {
	const [theme, setTheme] = useState<Theme>("light");

	useEffect(() => {
		setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
	}, []);

	const toDark = theme === "light";
	const label = toDark ? "深色模式" : "浅色模式";

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant="outline"
					size="icon"
					className="shrink-0 rounded-full"
					aria-label={`切换到${label}`}
					onClick={() => {
						const next: Theme = toDark ? "dark" : "light";
						applyTheme(next);
						setTheme(next);
					}}
				>
					{toDark ? <Moon size={15} /> : <Sun size={15} />}
				</Button>
			</TooltipTrigger>
			<TooltipContent side="right">切换到{label}</TooltipContent>
		</Tooltip>
	);
}
