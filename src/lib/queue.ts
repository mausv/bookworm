import { and, asc, eq, isNull, lte, type SQL, sql } from 'drizzle-orm'
import { db } from '@/db'
import { book, vocabEntry } from '@/db/schema'
import { type Grade, NEW_PER_DAY, reschedule, startOfLocalDay, statusOf } from './schedule'
import { selectVocab, vocabConditions, vocabOrder } from './vocab'

export interface ReviewScope {
  bookId?: string
  chapterId?: string
}

export interface Clock {
  now?: number
  tzOffset?: number
}

export function applyGrade(vocabId: string, grade: Grade, now: number) {
  const current = db
    .select({
      dueAt: vocabEntry.dueAt,
      intervalDays: vocabEntry.intervalDays,
      ease: vocabEntry.ease,
    })
    .from(vocabEntry)
    .where(eq(vocabEntry.id, vocabId))
    .get()
  if (!current) return undefined
  const next = reschedule(current, grade, now)
  const status = statusOf(next.intervalDays)
  db.update(vocabEntry)
    .set({ ...next, status })
    .where(eq(vocabEntry.id, vocabId))
    .run()
  return status
}

// New words started today across the whole library, so the daily allowance can't be dodged by
// switching books.
function startedToday(userId: string, now: number, tzOffset: number) {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(vocabEntry)
    .innerJoin(book, eq(book.id, vocabEntry.bookId))
    .where(
      and(
        eq(book.userId, userId),
        sql`(select min(qa.created_at) from quiz_attempt qa where qa.vocab_id = ${vocabEntry.id}) >= ${startOfLocalDay(now, tzOffset)}`
      )
    )
    .get()
  return row?.count ?? 0
}

function count(userId: string, scope: ReviewScope, condition: SQL) {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(vocabEntry)
    .innerJoin(book, eq(book.id, vocabEntry.bookId))
    .where(and(vocabConditions(userId, scope), condition))
    .get()
  return row?.count ?? 0
}

// `due` are scheduled words whose time has come, `fresh` the new words today's allowance still
// covers, and `waiting` the new words left for another day.
export function dueCounts(
  userId: string,
  scope: ReviewScope = {},
  { now = Date.now(), tzOffset = 0 }: Clock = {}
) {
  const unseen = count(userId, scope, isNull(vocabEntry.dueAt))
  const fresh = Math.min(unseen, Math.max(0, NEW_PER_DAY - startedToday(userId, now, tzOffset)))
  return {
    due: count(userId, scope, lte(vocabEntry.dueAt, new Date(now))),
    fresh,
    waiting: unseen - fresh,
  }
}

export function dueQueue(
  userId: string,
  scope: ReviewScope = {},
  { now = Date.now(), tzOffset = 0, limit = 200 }: Clock & { limit?: number } = {}
) {
  const counts = dueCounts(userId, scope, { now, tzOffset })
  const due = selectVocab()
    .where(and(vocabConditions(userId, scope), lte(vocabEntry.dueAt, new Date(now))))
    .orderBy(asc(vocabEntry.dueAt))
    .limit(limit)
    .all()
  const room = Math.min(counts.fresh, limit - due.length)
  const fresh = room
    ? selectVocab()
        .where(and(vocabConditions(userId, scope), isNull(vocabEntry.dueAt)))
        .orderBy(...vocabOrder())
        .limit(room)
        .all()
    : []
  return { items: [...due, ...fresh], ...counts }
}
