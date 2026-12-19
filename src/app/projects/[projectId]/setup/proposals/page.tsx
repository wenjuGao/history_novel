"use client";

import { useParams } from "next/navigation";
import { ProposalPanel } from "@/components/panels/proposal-panel";

export default function ProposalsStepPage() {
	const { projectId } = useParams<{ projectId: string }>();

	return (
		<div className="mx-auto w-full max-w-[60rem] px-4 py-6 pb-14 sm:px-[30px] sm:pt-[26px]">
			<ProposalPanel projectId={projectId} onSaved={() => undefined} />
		</div>
	);
}
