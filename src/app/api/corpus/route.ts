import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { isLoopbackRequest } from "@/lib/security";
import { toSimplified } from "@/lib/text-simplified.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
	if (!isLoopbackRequest(request)) {
		return NextResponse.json({ error: "仅允许本机访问。" }, { status: 403 });
	}
	const book = request.nextUrl.searchParams.get("book");
	const volume = request.nextUrl.searchParams.get("volume");
	const headers = { "cache-control": "no-store" };
	if (!book && volume !== null) {
		return NextResponse.json({ error: "请先选择史料书目。" }, { status: 400 });
	}
	if (!book) {
		const books = db.prepare(`SELECT b.book_id AS id, b.name, b.category, COUNT(v.volume_name) AS volumeCount
			FROM corpus_book b LEFT JOIN corpus_volume v ON v.book_id = b.book_id
			GROUP BY b.book_id ORDER BY b.rowid`).all();
		return NextResponse.json({ books }, { headers });
	}
	const selected = db.prepare("SELECT book_id AS id, name, category FROM corpus_book WHERE book_id = ?").get(book);
	if (!selected) return NextResponse.json({ error: "未找到该史料书目。" }, { status: 404 });
	if (volume === null) {
		const volumes = db.prepare("SELECT volume_name AS name FROM corpus_volume WHERE book_id = ?").all(book) as Array<{ name: string }>;
		volumes.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
		return NextResponse.json({ book: selected, volumes }, { headers });
	}
	const row = db.prepare(`SELECT volume_name AS name, text, source_url AS sourceUrl, oldid
		FROM corpus_volume WHERE book_id = ? AND volume_name = ?`).get(book, volume) as
		{ name: string; text: string; sourceUrl: string; oldid: string } | undefined;
	if (!row) return NextResponse.json({ error: "未找到该卷原文。" }, { status: 404 });
	const entries = db.prepare(`SELECT entry_key AS id, year_label AS yearLabel, text_modern AS text
		FROM corpus_entry WHERE book_id = ? AND volume_name = ?
		AND text_modern IS NOT NULL AND trim(text_modern) <> '' ORDER BY sequence, entry_key`)
		.all(book, volume) as Array<{ id: string; yearLabel: string; text: string }>;
	const translations = entries.flatMap(({ id, yearLabel, text }) => {
		const modern = text.trim();
		return modern ? [{ id, yearLabel: toSimplified(yearLabel), text: toSimplified(modern) }] : [];
	});
	return NextResponse.json({ book: selected, volume: { ...row, translations } }, { headers });
}
