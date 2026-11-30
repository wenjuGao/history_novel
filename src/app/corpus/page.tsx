import type { Metadata } from "next";
import { CorpusBrowser } from "@/components/corpus-browser";

export const metadata: Metadata = { title: "史料 | 史稿" };

export default function CorpusPage() {
	return <CorpusBrowser />;
}
