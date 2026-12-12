"use client";

import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

export function MarkdownEditor({
	label,
	value,
	onChange,
	readOnly = false,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	readOnly?: boolean;
}) {
	return (
		<Tabs defaultValue="edit" className="min-w-0 gap-0 rounded-lg border bg-surface">
			<div className="border-b px-2 py-1.5">
				<TabsList aria-label={`${label}编辑模式`}>
					<TabsTrigger value="edit">编辑 Markdown</TabsTrigger>
					<TabsTrigger value="preview">预览</TabsTrigger>
				</TabsList>
			</div>
			<TabsContent value="edit" forceMount className="data-[state=inactive]:hidden">
				<Textarea
					aria-label={label}
					readOnly={readOnly}
					value={value}
					onChange={(event) => onChange(event.target.value)}
					className="block h-72 min-h-48 resize-y rounded-t-none border-0 bg-transparent p-3 font-mono text-sm leading-relaxed focus-visible:ring-inset dark:bg-transparent"
				/>
			</TabsContent>
			<TabsContent value="preview" className="h-72 min-h-48 min-w-0 resize-y overflow-auto p-3 leading-relaxed wrap-anywhere focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
				{value.trim() ? (
					<div className="space-y-3 [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:font-mono [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_hr]:border-border [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-muted [&_pre]:p-2 [&_table]:border-collapse [&_:is(th,td)]:border [&_:is(th,td)]:px-2 [&_:is(th,td)]:py-1 [&_th]:bg-muted [&_ul]:list-disc [&_ul]:pl-5">
						<Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={["img"]}>{value}</Markdown>
					</div>
				) : (
					<p className="text-muted-foreground">暂无内容可预览。</p>
				)}
			</TabsContent>
		</Tabs>
	);
}
