"use client";

import { useParams } from "next/navigation";
import { DocumentImport } from "@/components/document-import";

export default function ReferencesStepPage() {
	const { projectId } = useParams<{ projectId: string }>();

	return (
		<div className="mx-auto w-full max-w-[60rem] px-4 py-6 pb-14 sm:px-[30px] sm:pt-[26px]">
			<DocumentImport projectId={projectId} onImported={() => undefined} />
		</div>
	);
}
