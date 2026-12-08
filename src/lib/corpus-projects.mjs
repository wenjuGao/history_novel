import { createHash, randomUUID } from 'node:crypto'

export function indexedCorpusBooks(database) {
	return database.prepare(
		'SELECT book_id AS id, name, volume_count AS volumes, start_year AS startYear, end_year AS endYear FROM corpus_book ORDER BY start_year',
	).all()
}

export function pinProjectCorpus(database, projectId, books, reportSha256, now, refreshExisting) {
	const pinned = database.prepare('SELECT books_json, pinned_at FROM project_corpus WHERE project_id = ?').get(projectId)
	const pinnedAt = pinned?.pinned_at ?? now
	const previousBooks = pinned && !refreshExisting ? JSON.parse(pinned.books_json) : []
	const previousIds = new Set(previousBooks.map((book) => book.id))
	const incoming = books.filter((book) => !previousIds.has(book.id))
	if (pinned && !refreshExisting && !incoming.length) return

	const pinnedBooks = [...previousBooks, ...incoming].sort((a, b) => a.startYear - b.startYear)
	database.transaction(() => {
		database.prepare(
			`INSERT INTO project_corpus(project_id, report_sha256, books_json, pinned_at, updated_at) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(project_id) DO UPDATE SET report_sha256 = excluded.report_sha256, books_json = excluded.books_json, updated_at = excluded.updated_at`,
		).run(projectId, reportSha256, JSON.stringify(pinnedBooks), pinnedAt, now)

		const findDocument = database.prepare("SELECT id FROM documents WHERE project_id = ? AND category = 'history' AND corpus_ref = ?")
		const updateDocument = database.prepare('UPDATE documents SET title = ?, sha256 = ? WHERE id = ?')
		const insertDocument = database.prepare(
			`INSERT INTO documents(id, project_id, category, title, filename, sha256, content, created_at, corpus_ref)
			 VALUES (?, ?, 'history', ?, '', ?, '', ?, ?)`,
		)
		for (const book of incoming) {
			const existing = findDocument.get(projectId, book.id)
			const sha = createHash('sha256').update(['corpus', projectId, book.id, reportSha256].join('\u0000'), 'utf8').digest('hex')
			if (!existing) insertDocument.run(randomUUID(), projectId, book.name, sha, now, book.id)
			else if (refreshExisting) updateDocument.run(book.name, sha, existing.id)
		}
	})()
	return { reportSha256, books: pinnedBooks, pinnedAt, updatedAt: now }
}
