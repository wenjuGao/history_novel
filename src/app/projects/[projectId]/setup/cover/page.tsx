import { notFound } from "next/navigation";
import { BookDesignPanel } from "@/components/panels/book-design-panel";
import { bookDesign } from "@/lib/book-design";

export default async function BookCoverPage({ params }: { params: Promise<{ projectId: string }> }) {
	const { projectId } = await params;
	const design = bookDesign(projectId);
	if (!design) notFound();
	return <BookDesignPanel key={projectId} projectId={projectId} mode="cover" initialDesign={design} />;
}
