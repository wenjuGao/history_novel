"use client";

import { useParams } from "next/navigation";
import { ChapterWorkspace } from "@/components/chapter-workspace";

export default function ChaptersPage() {
	const { projectId } = useParams<{ projectId: string }>();

	return (
		<div className="mx-auto flex h-full min-h-0 w-full max-w-[80rem] flex-col px-4 py-[18px] pb-14 sm:px-7">
			<ChapterWorkspace projectId={projectId} initialView="reading" />
		</div>
	);
}
