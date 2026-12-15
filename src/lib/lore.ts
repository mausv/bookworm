import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/db'
import { chapter, highlight, loreEntry, loreHighlight } from '@/db/schema'
import type { LoreKind } from '@/shared/types'
import { ownedLore, ownsBook } from './access'
import { getSeries } from './series'

function entriesOf(bookIds: string[], kind?: LoreKind) {
  if (!bookIds.length) return []
  const entries = db
    .select()
    .from(loreEntry)
    .where(and(inArray(loreEntry.bookId, bookIds), kind ? eq(loreEntry.kind, kind) : undefined))
    .orderBy(asc(loreEntry.kind), asc(loreEntry.name))
    .all()
  const links = entries.length
    ? db
        .select({
          loreId: loreHighlight.loreId,
          id: highlight.id,
          text: highlight.text,
          chapter: chapter.title,
          chapterPosition: chapter.position,
          locStart: highlight.locStart,
        })
        .from(loreHighlight)
        .innerJoin(highlight, eq(highlight.id, loreHighlight.highlightId))
        .leftJoin(chapter, eq(chapter.id, highlight.chapterId))
        .where(
          inArray(
            loreHighlight.loreId,
            entries.map((e) => e.id)
          )
        )
        .orderBy(asc(chapter.position), asc(highlight.locStart))
        .all()
    : []
  return entries.map((e) => ({
    ...e,
    highlights: links.filter((l) => l.loreId === e.id).map(({ loreId, ...h }) => h),
  }))
}

type Entry = ReturnType<typeof entriesOf>[number]

// Reading up to a chapter: later highlights are dropped and entries first met after it disappear.
// Notes are flagged as spoilers when they may reach past the chapter, which is when some of the
// entry's highlights were dropped or it has none to place it.
function upTo(entries: Entry[], position: number | undefined) {
  if (position === undefined) return entries.map((e) => present(e))
  return entries.flatMap((e) => {
    const highlights = e.highlights.filter(
      (h) => h.chapterPosition === null || h.chapterPosition <= position
    )
    if (e.highlights.length && !highlights.length) return []
    return [
      present({ ...e, highlights }, highlights.length < e.highlights.length || !highlights.length),
    ]
  })
}

function present({ highlights, ...entry }: Entry, spoiler = false) {
  return {
    ...entry,
    spoiler,
    highlights: highlights.map(({ chapterPosition, ...h }) => h),
  }
}

function positionOf(bookId: string, chapterId: string) {
  return db
    .select({ position: chapter.position })
    .from(chapter)
    .where(and(eq(chapter.id, chapterId), eq(chapter.bookId, bookId)))
    .get()?.position
}

export interface LoreOptions {
  kind?: LoreKind
  upToChapterId?: string
}

// An unknown chapter shows nothing rather than everything.
export function listLore(
  userId: string,
  bookId: string,
  { kind, upToChapterId }: LoreOptions = {}
) {
  if (!ownsBook(userId, bookId)) return []
  const position = upToChapterId ? positionOf(bookId, upToChapterId) : undefined
  if (upToChapterId && position === undefined) return []
  return upTo(entriesOf([bookId], kind), position)
}

export interface SeriesLoreOptions {
  kind?: LoreKind
  upTo?: { bookId: string; chapterId?: string }
}

// Entries with the same name across a series become one, with a part per book in reading order.
export function seriesLore(
  userId: string,
  seriesId: string,
  { kind, upTo: cutoff }: SeriesLoreOptions = {}
) {
  const found = getSeries(userId, seriesId)
  if (!found) return undefined
  const last = cutoff
    ? found.books.findIndex((b) => b.id === cutoff.bookId)
    : found.books.length - 1
  const books = found.books.slice(0, last + 1)
  const position = cutoff?.chapterId ? positionOf(cutoff.bookId, cutoff.chapterId) : undefined
  if (cutoff?.chapterId && position === undefined) return []

  const all = entriesOf(
    books.map((b) => b.id),
    kind
  )
  const merged = new Map<
    string,
    { name: string; kind: LoreKind; parts: (ReturnType<typeof present> & { bookTitle: string })[] }
  >()
  for (const { id, title } of books) {
    const inBook = all.filter((e) => e.bookId === id)
    for (const part of upTo(inBook, id === cutoff?.bookId ? position : undefined)) {
      const key = part.name.toLowerCase()
      const entry = merged.get(key) ?? { name: part.name, kind: part.kind, parts: [] }
      entry.parts.push({ ...part, bookTitle: title })
      merged.set(key, entry)
    }
  }
  return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export interface LoreInput {
  bookId: string
  name: string
  kind: LoreKind
  body?: string
  highlightIds?: string[]
}

function findByName(bookId: string, name: string) {
  return db
    .select()
    .from(loreEntry)
    .where(and(eq(loreEntry.bookId, bookId), sql`lower(${loreEntry.name}) = lower(${name})`))
    .get()
}

function link(loreId: string, bookId: string, highlightIds: string[]) {
  if (!highlightIds.length) return
  const valid = db
    .select({ id: highlight.id })
    .from(highlight)
    .where(and(eq(highlight.bookId, bookId), inArray(highlight.id, highlightIds)))
    .all()
  if (valid.length) {
    db.insert(loreHighlight)
      .values(valid.map(({ id }) => ({ loreId, highlightId: id })))
      .onConflictDoNothing()
      .run()
  }
}

function entryOf(bookId: string, id: string) {
  return upTo(entriesOf([bookId]), undefined).find((e) => e.id === id)
}

export function upsertLore(
  userId: string,
  { bookId, name, kind, body, highlightIds = [] }: LoreInput
) {
  if (!ownsBook(userId, bookId)) return { error: 'Book not found' }
  return db.transaction(() => {
    const existing = findByName(bookId, name.trim())
    const entry = existing
      ? db
          .update(loreEntry)
          .set({ kind, ...(body !== undefined && { body }) })
          .where(eq(loreEntry.id, existing.id))
          .returning()
          .get()
      : db
          .insert(loreEntry)
          .values({ bookId, name: name.trim(), kind, body: body ?? '' })
          .returning()
          .get()
    link(entry.id, bookId, highlightIds)
    return { lore: entryOf(bookId, entry.id), created: !existing }
  })
}

export function updateLore(
  userId: string,
  id: string,
  values: Partial<Pick<typeof loreEntry.$inferInsert, 'name' | 'kind' | 'body'>>
) {
  const owned = ownedLore(userId, id)
  if (!owned) return { error: 'Lore entry not found' }
  const clash = values.name === undefined ? undefined : findByName(owned.bookId, values.name)
  if (clash && clash.id !== id) {
    return { error: `This book already has an entry called "${values.name}"` }
  }
  db.update(loreEntry).set(values).where(eq(loreEntry.id, id)).run()
  return { lore: entryOf(owned.bookId, id) }
}

export function unlinkLoreHighlight(userId: string, loreId: string, highlightId: string) {
  if (!ownedLore(userId, loreId)) return { error: 'Lore entry not found' }
  db.delete(loreHighlight)
    .where(and(eq(loreHighlight.loreId, loreId), eq(loreHighlight.highlightId, highlightId)))
    .run()
  return {}
}

export function deleteLore(userId: string, id: string) {
  if (!ownedLore(userId, id)) return { error: 'Lore entry not found' }
  db.delete(loreEntry).where(eq(loreEntry.id, id)).run()
  return {}
}
