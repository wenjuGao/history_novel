import { listProjects, resolveProjectEntry } from "@/lib/projects";
import { WorksHome, type WorkSummary } from "@/components/works-home";

export const dynamic = "force-dynamic";

export default function Home() {
	const works: WorkSummary[] = listProjects().map((project) => ({
		...project,
		entry: resolveProjectEntry(project.id),
		updatedAtLabel: new Date(project.updatedAt).toLocaleString("zh-CN"),
	}));

	return <WorksHome works={works} />;
}
