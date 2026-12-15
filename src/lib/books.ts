import { and, asc, eq, sql } from 'drizzle-orm'
import { db } from '@/db'
import { book, chapter, highlight, loreEntry, series } from '@/db/schema'
import { HIGHLIGHT_TYPES, type HighlightType } from '@/shared/types'
import { setBookSeries } from './series'

export type TypeCounts = Record<HighlightType, number>

function emptyCounts(): TypeCounts {
  return { vocab: 0, quote: 0, lore: 0, unclassified: 0 }
}

function countsBy<K extends string>(rows: { key: K | null; type: HighlightType; count: number }[]) {
  const counts = new Map<K | null, TypeCounts>()
  for (const { key, type, count } of rows) {
    const entry = counts.get(key) ?? emptyCounts()
    entry[type] = count
    counts.set(key, entry)
  }
  return counts
}

const missingDefinitions = sql<number>`(
  select count(*) from vocab_entry v where v.book_id = book.id
  and (v.definition is null or v.definition = '')
  and exists (select 1 from highlight h where h.vocab_id = v.id and h.type = 'vocab')
)`

const missingSynonyms = sql<number>`(
  select count(*) from vocab_entry v where v.book_id = book.id and v.synonyms is null
  and v.definition is not null and v.definition != ''
  and exists (select 1 from highlight h where h.vocab_id = v.id and h.type = 'vocab')
)`

const missingExplanations = sql<number>`(
  select count(*) from highlight h where h.book_id = book.id and h.type = 'quote'
  and (h.explanation is null or h.explanation = '')
)`

function selectWithMissing() {
  return db
    .select({
      book,
      series: series.name,
      definitions: missingDefinitions,
      synonyms: missingSynonyms,
      explanations: missingExplanations,
    })
    .from(book)
    .leftJoin(series, eq(series.id, book.seriesId))
}

function owned(userId: string, id: string) {
  return and(eq(book.id, id), eq(book.userId, userId))
}

export function listBooks(userId: string) {
  const books = selectWithMissing().where(eq(book.userId, userId)).orderBy(asc(book.title)).all()
  const counts = countsBy(
    db
      .select({ key: highlight.bookId, type: highlight.type, count: sql<number>`count(*)` })
      .from(highlight)
      .innerJoin(book, eq(book.id, highlight.bookId))
      .where(eq(book.userId, userId))
      .groupBy(highlight.bookId, highlight.type)
      .all()
  )
  return books.map(({ book: b, series: seriesName, ...missing }) => ({
    ...b,
    series: seriesName,
    counts: counts.get(b.id) ?? emptyCounts(),
    missing,
  }))
}

export function getBook(userId: string, id: string) {
  const row = selectWithMissing().where(owned(userId, id)).get()
  if (!row) return undefined
  const { book: found, series: seriesName, ...missing } = row
  const counts = countsBy(
    db
      .select({ key: highlight.chapterId, type: highlight.type, count: sql<number>`count(*)` })
      .from(highlight)
      .where(eq(highlight.bookId, id))
      .groupBy(highlight.chapterId, highlight.type)
      .all()
  )
  const chapters = db
    .select()
    .from(chapter)
    .where(eq(chapter.bookId, id))
    .orderBy(asc(chapter.position))
    .all()
    .map((c) => ({ ...c, counts: counts.get(c.id) ?? emptyCounts() }))
  const total = emptyCounts()
  for (const c of counts.values()) for (const t of HIGHLIGHT_TYPES) total[t] += c[t]
  const lore = db
    .select({ count: sql<number>`count(*)` })
    .from(loreEntry)
    .where(eq(loreEntry.bookId, id))
    .get()
  return {
    ...found,
    series: seriesName,
    counts: total,
    missing,
    loreEntries: lore?.count ?? 0,
    chapters,
    unchaptered: counts.get(null) ?? emptyCounts(),
  }
}

export interface BookUpdate {
  title?: string
  author?: string | null
  language?: string
  series?: string | null
  seriesPosition?: number | null
}

export function updateBook(
  userId: string,
  id: string,
  { series: seriesName, seriesPosition, ...values }: BookUpdate
) {
  if (!db.select({ id: book.id }).from(book).where(owned(userId, id)).get()) {
    return { error: 'Book not found' }
  }
  if (Object.keys(values).length) db.update(book).set(values).where(owned(userId, id)).run()
  if (seriesName !== undefined || seriesPosition !== undefined) {
    setBookSeries(userId, id, { series: seriesName, seriesPosition })
  }
  return { book: getBook(userId, id) }
}

export function deleteBook(userId: string, id: string) {
  const { changes } = db.delete(book).where(owned(userId, id)).run()
  return changes ? {} : { error: 'Book not found' }
}
