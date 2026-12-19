"use client";

import { useParams } from "next/navigation";
import { ScopePanel } from "@/components/panels/scope-panel";

export default function ScopeStepPage() {
	const { projectId } = useParams<{ projectId: string }>();

	return (
		<div className="mx-auto w-full max-w-[60rem] px-4 py-6 pb-14 sm:px-[30px] sm:pt-[26px]">
			<ScopePanel projectId={projectId} onSaved={() => undefined} />
		</div>
	);
}
