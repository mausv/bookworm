import { and, eq, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { db } from '@/db'
import { book, chapter, highlight } from '@/db/schema'
import { appleBooks } from '@/importers/apple-books'
import { clippings } from '@/importers/clippings'
import { isSqlite, openDatabase } from '@/importers/database'
import { kindleHtml } from '@/importers/kindle-html'
import { kobo } from '@/importers/kobo'
import { koreader } from '@/importers/koreader'
import { readest } from '@/importers/readest'
import { normalizeText } from '@/importers/text'
import type {
  DatabaseImport,
  DatabaseImporter,
  Importer,
  ParsedBook,
  ParsedHighlight,
  UploadedDatabase,
} from '@/importers/types'
import type { HighlightType, Source } from '@/shared/types'
import { ownsBook } from './access'
import { type ColorMap, getColorMap, typeForColor } from './colors'
import { getHighlight } from './highlights'
import { enrichInBackground } from './enrich'
import { ensureVocab } from './vocab'

export const importers: Importer[] = [kindleHtml, clippings, readest, koreader]
const databaseImporters: DatabaseImporter[] = [kobo, appleBooks]

export interface BookImportResult {
  bookId: string
  title: string
  added: number
  updated: number
  unchanged: number
}

export function bookMatchKey(title: string, author?: string | null) {
  return `${normalizeText(title)}|${normalizeText(author ?? '')}`
}

export function dedupKey(h: Pick<ParsedHighlight, 'text' | 'locStart' | 'cfi' | 'page'>) {
  return `${normalizeText(h.text)}@${h.locStart ?? h.cfi ?? h.page ?? ''}`
}

function located(h: { locStart?: number | null; cfi?: string | null }) {
  return h.locStart != null || h.cfi != null
}

// A Kindle PDF only knows pages, so its highlights can't share a key with the same highlight from
// an export that has locations. When exactly one side has a location, the text alone matches.
function findExisting(bookId: string, h: ParsedHighlight, key: string) {
  const prefix = `${normalizeText(h.text)}@`
  const length = [...prefix].length
  return (
    db
      .select()
      .from(highlight)
      .where(and(eq(highlight.bookId, bookId), eq(highlight.dedupKey, key)))
      .get() ??
    db
      .select()
      .from(highlight)
      .where(
        and(
          eq(highlight.bookId, bookId),
          sql`substr(${highlight.dedupKey}, 1, ${length}) = ${prefix}`,
          sql`instr(substr(${highlight.dedupKey}, ${length + 1}), '@') = 0`,
          located(h)
            ? and(isNull(highlight.locStart), isNull(highlight.cfi))
            : or(isNotNull(highlight.locStart), isNotNull(highlight.cfi))
        )
      )
      .get()
  )
}

function upsertBook(userId: string, parsed: Omit<ParsedBook, 'highlights'>, language?: string) {
  const matchKey = bookMatchKey(parsed.title, parsed.author)
  return (
    db
      .select()
      .from(book)
      .where(and(eq(book.userId, userId), eq(book.matchKey, matchKey)))
      .get() ??
    db
      .insert(book)
      .values({ userId, title: parsed.title, author: parsed.author, matchKey, language })
      .returning()
      .get()
  )
}

function chapterIds(bookId: string, titles: (string | undefined)[]) {
  const existing = db.select().from(chapter).where(eq(chapter.bookId, bookId)).all()
  const ids = new Map(existing.map((c) => [c.title, c.id]))
  let position = Math.max(-1, ...existing.map((c) => c.position)) + 1
  for (const title of titles) {
    if (!title || ids.has(title)) continue
    const { id } = db
      .insert(chapter)
      .values({ bookId, title, position: position++ })
      .returning({ id: chapter.id })
      .get()
    ids.set(title, id)
  }
  return ids
}

function importBook(
  userId: string,
  parsed: ParsedBook,
  source: Source,
  colors: ColorMap
): BookImportResult {
  const target = upsertBook(userId, parsed)
  const chapters = chapterIds(
    target.id,
    parsed.highlights.map((h) => h.chapter)
  )
  const result = { bookId: target.id, title: target.title, added: 0, updated: 0, unchanged: 0 }

  for (const h of parsed.highlights) {
    const key = dedupKey(h)
    const type = typeForColor(colors, h.color)
    const chapterId = h.chapter ? (chapters.get(h.chapter) ?? null) : null
    const existing = findExisting(target.id, h, key)

    if (!existing) {
      const { id } = db
        .insert(highlight)
        .values({
          bookId: target.id,
          chapterId,
          text: h.text,
          dedupKey: key,
          type,
          color: h.color,
          source,
          locStart: h.locStart,
          locEnd: h.locEnd,
          page: h.page,
          cfi: h.cfi,
          note: h.note,
          highlightedAt: h.createdAt,
        })
        .returning({ id: highlight.id })
        .get()
      if (type === 'vocab') ensureVocab(id)
      result.added++
      continue
    }

    const patch = {
      ...(located(h) &&
        !located(existing) && { dedupKey: key, locStart: h.locStart, locEnd: h.locEnd }),
      ...(!existing.color && h.color && { color: h.color }),
      ...(existing.type === 'unclassified' && type !== 'unclassified' && { type }),
      ...(!existing.chapterId && chapterId && { chapterId }),
      ...(!existing.note && h.note && { note: h.note }),
      ...(!existing.page && h.page && { page: h.page }),
      ...(!existing.cfi && h.cfi && { cfi: h.cfi }),
      ...(!existing.highlightedAt && h.createdAt && { highlightedAt: h.createdAt }),
    }
    if (!Object.keys(patch).length) {
      result.unchanged++
      continue
    }
    db.update(highlight).set(patch).where(eq(highlight.id, existing.id)).run()
    if (patch.type === 'vocab') ensureVocab(existing.id)
    result.updated++
  }
  return result
}

function saveBooks(userId: string, source: Source, parsed: ParsedBook[]) {
  if (!parsed.some((b) => b.highlights.length)) return { error: 'No highlights found in the file' }
  const colors = getColorMap(userId, source)
  const result = db.transaction(() => ({
    source,
    books: parsed
      .filter((b) => b.highlights.length)
      .map((b) => importBook(userId, b, source, colors)),
  }))
  enrichInBackground(
    userId,
    result.books.map((b) => b.bookId)
  )
  return result
}

export function importContent(userId: string, content: string, source?: Source) {
  const importer = source
    ? importers.find((i) => i.source === source)
    : importers.find((i) => i.detect(content))
  if (!importer) return { error: 'Unrecognized file format' }
  return saveBooks(userId, importer.source, importer.parse(content))
}

function importDatabases(userId: string, databases: UploadedDatabase[], source?: Source) {
  const pending = new Set(databases)
  const results = []
  for (const importer of databaseImporters) {
    if (source && importer.source !== source) continue
    const claimed = [...pending].filter((d) => importer.detect(d))
    if (!claimed.length) continue
    for (const d of claimed) pending.delete(d)
    let imports: DatabaseImport[]
    try {
      imports = importer.parse(claimed)
    } catch (error) {
      imports = [
        {
          files: claimed.map((d) => d.file),
          error: `Could not read the database: ${String(error)}`,
        },
      ]
    }
    for (const i of imports) {
      const file = i.files.join(' + ')
      results.push(
        'error' in i
          ? { file, error: i.error }
          : { file, ...saveBooks(userId, importer.source, i.books) }
      )
    }
  }
  for (const d of pending) results.push({ file: d.file, error: 'Unrecognized file format' })
  return results
}

// SQLite files go to the database importers together, so files that belong together (the Apple
// Books annotation and library databases) can be read as one; anything else is UTF-8 text.
export function importFiles(
  userId: string,
  files: { name: string; bytes: Uint8Array }[],
  source?: Source
) {
  const results = []
  const databases: UploadedDatabase[] = []
  for (const { name, bytes } of files) {
    if (!isSqlite(bytes)) {
      results.push({
        file: name,
        ...importContent(userId, new TextDecoder().decode(bytes), source),
      })
      continue
    }
    try {
      databases.push(openDatabase(name, bytes))
    } catch {
      results.push({ file: name, error: 'Unreadable SQLite database' })
    }
  }
  try {
    return [...results, ...importDatabases(userId, databases, source)]
  } finally {
    for (const d of databases) d.db.close()
  }
}

export interface ManualHighlight {
  bookId?: string
  book?: { title: string; author?: string | null; language?: string }
  text: string
  type: HighlightType
  chapter?: string | null
  page?: string | null
  note?: string | null
}

export function addHighlight(userId: string, input: ManualHighlight) {
  if (input.bookId && !ownsBook(userId, input.bookId)) return { error: 'Book not found' }
  if (!input.bookId && !input.book) return { error: 'A book is required' }
  const result = db.transaction(() => {
    const bookId =
      input.bookId ??
      upsertBook(
        userId,
        { title: input.book?.title ?? '', author: input.book?.author ?? undefined },
        input.book?.language
      ).id
    const chapterId = input.chapter ? chapterIds(bookId, [input.chapter]).get(input.chapter) : null
    const key = dedupKey({ text: input.text, page: input.page ?? undefined })
    const existing = db
      .select({ id: highlight.id })
      .from(highlight)
      .where(and(eq(highlight.bookId, bookId), eq(highlight.dedupKey, key)))
      .get()
    const id =
      existing?.id ??
      db
        .insert(highlight)
        .values({
          bookId,
          chapterId,
          text: input.text,
          dedupKey: key,
          type: input.type,
          source: 'manual',
          page: input.page,
          note: input.note,
          highlightedAt: new Date(),
        })
        .returning({ id: highlight.id })
        .get().id
    if (!existing && input.type === 'vocab') ensureVocab(id)
    return { highlight: getHighlight(userId, id), created: !existing }
  })
  if (result.created && input.type === 'vocab' && result.highlight) {
    enrichInBackground(userId, [result.highlight.bookId])
  }
  return result
}
