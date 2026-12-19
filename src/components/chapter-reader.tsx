"use client";

import { ChapterWorkspace } from "@/components/chapter-workspace";

/** 章节正文直达：初始进入正文视图并定位到指定章节。 */
export function ChapterReader({ projectId, chapterId }: { projectId: string; chapterId: string }) {
	return (
		<div className="mx-auto flex h-full min-h-0 w-full max-w-[80rem] flex-col px-4 py-[18px] pb-14 sm:px-7">
			<ChapterWorkspace projectId={projectId} initialChapterId={chapterId} initialView="reading" />
		</div>
	);
}
