import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { DatabaseImporter, ParsedBook } from './types'

// Values of Bookmark.Color on color firmware, in the order the reader offers them.
const COLORS = ['yellow', 'pink', 'blue', 'green']

const rowSchema = z.object({
  volumeId: z.string(),
  contentId: z.string(),
  path: z.string(),
  offset: z.number(),
  text: z.string(),
  note: z.string().nullable(),
  createdAt: z.string().nullable(),
  color: z.number().nullable(),
  title: z.string().nullable(),
  author: z.string().nullable(),
  chapter: z.string().nullable(),
})

function koboDate(value: string | null) {
  const match = value?.match(/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)/)
  return match ? new Date(`${match[1]}T${match[2]}Z`) : undefined
}

function readBooks(db: Database.Database) {
  const columns = db.prepare("SELECT name FROM pragma_table_info('Bookmark')").pluck().all()
  const color = columns.includes('Color') ? 'CAST(b.Color AS INTEGER)' : 'NULL'
  // Kepub bookmarks point at a spine file; its table-of-contents entries are content rows of
  // type 899 whose ContentID is the file's followed by "-<depth>" or "#<anchor>-<depth>".
  const rows = db
    .prepare(
      `SELECT b.VolumeID AS volumeId, b.ContentID AS contentId, b.StartContainerPath AS path,
        b.StartOffset AS offset, b.Text AS text, b.Annotation AS note, b.DateCreated AS createdAt,
        ${color} AS color, IFNULL(book.Title, part.BookTitle) AS title, book.Attribution AS author,
        IFNULL((
          SELECT toc.Title FROM content toc
          WHERE toc.ContentType = '899' AND toc.BookID = b.VolumeID
            AND substr(toc.ContentID, 1, length(b.ContentID)) = b.ContentID
            AND substr(toc.ContentID, length(b.ContentID) + 1, 1) IN ('-', '#')
          ORDER BY toc.VolumeIndex LIMIT 1
        ), part.Title) AS chapter
      FROM Bookmark b
      LEFT JOIN content book ON book.ContentID = b.VolumeID AND book.ContentType = '6'
      LEFT JOIN content part ON part.ContentID = b.ContentID
      WHERE trim(IFNULL(b.Text, '')) <> '' AND lower(b.Hidden) NOT IN ('true', '1')
      ORDER BY b.VolumeID, part.VolumeIndex, b.ChapterProgress, b.StartOffset`
    )
    .all()

  const parsed = z.array(rowSchema).safeParse(rows)
  if (!parsed.success) return undefined
  const books = new Map<string, ParsedBook>()
  for (const row of parsed.data) {
    if (!row.title?.trim()) continue
    const book = books.get(row.volumeId) ?? {
      title: row.title.trim(),
      author: row.author?.trim() || undefined,
      highlights: [],
    }
    books.set(row.volumeId, book)
    // Kobo has no CFI. The container path and offset within the spine file locate a highlight
    // just as well; the book's own path is dropped so moving the file on the device keeps it.
    const part = row.contentId.startsWith(row.volumeId)
      ? row.contentId.slice(row.volumeId.length)
      : row.contentId
    book.highlights.push({
      text: row.text.trim(),
      color: row.color === null ? undefined : COLORS[row.color],
      chapter: row.chapter?.trim() || undefined,
      cfi: `${part}#${row.path}:${row.offset}`,
      note: row.note?.trim() || undefined,
      createdAt: koboDate(row.createdAt),
    })
  }
  return [...books.values()]
}

export const kobo: DatabaseImporter = {
  source: 'kobo',

  detect(database) {
    return database.tables.has('Bookmark') && database.tables.has('content')
  },

  parse(databases) {
    return databases.map((d) => {
      const books = readBooks(d.db)
      if (!books) return { files: [d.file], error: 'This Kobo database has an unexpected layout' }
      return { files: [d.file], books }
    })
  },
}
