"use client";

import { useStory } from "@/components/story-provider";
import { useParams } from "next/navigation";
import { ChapterPlanner } from "@/components/panels/chapter-planner";
import { OutlinePanel } from "@/components/panels/outline-panel";
import { PlanPanel } from "@/components/panels/plan-panel";

export default function OutlineStepPage() {
	const story = useStory();
	const { projectId } = useParams<{ projectId: string }>();

	return (
		<div className="mx-auto flex w-full max-w-[60rem] flex-col gap-3.5 px-4 py-6 pb-14 sm:px-[30px] sm:pt-[26px]">
			<ChapterPlanner projectId={projectId} />
			<details className="rounded-lg border p-4">
				<summary className="cursor-pointer text-sm">全书重建、用量预估与生成详情</summary>
				<OutlinePanel key={story.data?.version} projectId={projectId} onSaved={() => undefined} />
			</details>
			<details className="rounded-lg border p-4">
				<summary className="cursor-pointer text-sm">编辑全书梗概与确认写作</summary>
				<PlanPanel onSaved={() => undefined} />
			</details>
		</div>
	);
}
