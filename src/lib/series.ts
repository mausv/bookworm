import { and, asc, eq, inArray, notExists, sql } from 'drizzle-orm'
import { db } from '@/db'
import { book, chapter, series } from '@/db/schema'

const bookOrder = [sql`${book.seriesPosition} is null`, asc(book.seriesPosition), asc(book.title)]

function findOrCreate(userId: string, name: string) {
  return (
    db
      .select({ id: series.id })
      .from(series)
      .where(and(eq(series.userId, userId), sql`lower(${series.name}) = lower(${name})`))
      .get() ?? db.insert(series).values({ userId, name }).returning({ id: series.id }).get()
  )
}

function pruneEmpty(userId: string) {
  db.delete(series)
    .where(
      and(
        eq(series.userId, userId),
        notExists(db.select({ id: book.id }).from(book).where(eq(book.seriesId, series.id)))
      )
    )
    .run()
}

// Books take positions 1..n in the order given; a null name takes them out of their series.
export function setSeries(userId: string, name: string | null, bookIds: string[]) {
  return db.transaction(() => {
    const owned = db
      .select({ id: book.id })
      .from(book)
      .where(and(eq(book.userId, userId), inArray(book.id, bookIds)))
      .all()
      .map((b) => b.id)
    const seriesId = name === null || !owned.length ? null : findOrCreate(userId, name).id
    for (const id of owned) {
      db.update(book)
        .set({ seriesId, seriesPosition: seriesId ? bookIds.indexOf(id) + 1 : null })
        .where(eq(book.id, id))
        .run()
    }
    pruneEmpty(userId)
    return { updated: owned.length, seriesId }
  })
}

export function setBookSeries(
  userId: string,
  bookId: string,
  { series: name, seriesPosition }: { series?: string | null; seriesPosition?: number | null }
) {
  db.transaction(() => {
    const values = {
      ...(name !== undefined && { seriesId: name === null ? null : findOrCreate(userId, name).id }),
      ...(name === null
        ? { seriesPosition: null }
        : seriesPosition !== undefined && { seriesPosition }),
    }
    db.update(book)
      .set(values)
      .where(and(eq(book.id, bookId), eq(book.userId, userId)))
      .run()
    pruneEmpty(userId)
  })
}

function booksOf(seriesIds: string[]) {
  if (!seriesIds.length) return []
  return db
    .select({
      id: book.id,
      title: book.title,
      author: book.author,
      seriesId: book.seriesId,
      seriesPosition: book.seriesPosition,
    })
    .from(book)
    .where(inArray(book.seriesId, seriesIds))
    .orderBy(...bookOrder)
    .all()
}

export function listSeries(userId: string) {
  const all = db
    .select({ id: series.id, name: series.name })
    .from(series)
    .where(eq(series.userId, userId))
    .orderBy(asc(series.name))
    .all()
  const books = booksOf(all.map((s) => s.id))
  return all.map((s) => ({ ...s, books: books.filter((b) => b.seriesId === s.id) }))
}

export function getSeries(userId: string, id: string) {
  const found = db
    .select({ id: series.id, name: series.name })
    .from(series)
    .where(and(eq(series.id, id), eq(series.userId, userId)))
    .get()
  if (!found) return undefined
  const books = booksOf([id])
  const chapters = books.length
    ? db
        .select({ id: chapter.id, bookId: chapter.bookId, title: chapter.title })
        .from(chapter)
        .where(
          inArray(
            chapter.bookId,
            books.map((b) => b.id)
          )
        )
        .orderBy(asc(chapter.position))
        .all()
    : []
  return {
    ...found,
    books: books.map((b) => ({
      ...b,
      chapters: chapters.filter((c) => c.bookId === b.id).map(({ bookId, ...c }) => c),
    })),
  }
}

export function renameSeries(userId: string, id: string, name: string) {
  const clash = db
    .select({ id: series.id })
    .from(series)
    .where(and(eq(series.userId, userId), sql`lower(${series.name}) = lower(${name})`))
    .get()
  if (clash && clash.id !== id) return { error: `You already have a series called "${name}"` }
  const { changes } = db
    .update(series)
    .set({ name })
    .where(and(eq(series.id, id), eq(series.userId, userId)))
    .run()
  return changes ? { series: getSeries(userId, id) } : { error: 'Series not found' }
}

export function deleteSeries(userId: string, id: string) {
  return db.transaction(() => {
    const { changes } = db
      .delete(series)
      .where(and(eq(series.id, id), eq(series.userId, userId)))
      .run()
    if (!changes) return { error: 'Series not found' }
    db.update(book)
      .set({ seriesPosition: null })
      .where(and(eq(book.userId, userId), sql`${book.seriesId} is null`))
      .run()
    return {}
  })
}
