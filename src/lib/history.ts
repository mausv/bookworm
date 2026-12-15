import { and, asc, desc, eq, isNotNull, lt, sql } from 'drizzle-orm'
import { db } from '@/db'
import { book, quizAttempt, vocabEntry } from '@/db/schema'
import type { VocabStatus } from '@/shared/types'
import { ownedVocabIds } from './access'
import { applyGrade, dueCounts } from './queue'
import { DAY_MS, type Grade } from './schedule'
import { vocabConditions } from './vocab'

const FORECAST_DAYS = 14

export interface Review {
  vocabId: string
  mode: 'card' | 'match'
  grade: Grade
  at?: number
}

// `at` is when the review happened on a device that was offline; it can't be in the future.
export function recordReviews(userId: string, reviews: Review[], now = Date.now()) {
  const owned = new Set(ownedVocabIds(userId, [...new Set(reviews.map((r) => r.vocabId))]))
  const rows = reviews
    .filter((r) => owned.has(r.vocabId))
    .map((r) => ({ ...r, at: Math.min(r.at ?? now, now) }))
    .sort((a, b) => a.at - b.at)
  db.transaction(() => {
    for (const { vocabId, mode, grade, at } of rows) {
      db.insert(quizAttempt)
        .values({ vocabId, mode, correct: grade !== 'again', createdAt: new Date(at) })
        .run()
      applyGrade(vocabId, grade, at)
    }
  })
  return { recorded: rows.length }
}

function localDay(ms: number, tzOffset: number) {
  return new Date(ms - tzOffset * 60_000).toISOString().slice(0, 10)
}

// Consecutive days with a review ending today, or yesterday so a streak survives until the day
// is over. `days` is sorted newest first.
function streakOf(days: string[], today: string) {
  let expected = days[0] === today ? today : previousDay(today)
  let streak = 0
  for (const day of days) {
    if (day !== expected) break
    streak++
    expected = previousDay(expected)
  }
  return streak
}

function previousDay(day: string) {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)
}

type Scope = { bookId?: string; chapterId?: string }

// Words coming due on each of the next two weeks; anything overdue counts for today.
function forecast(userId: string, scope: Scope, now: number, tzOffset: number) {
  const today = localDay(now, tzOffset)
  const day = sql<string>`date(${vocabEntry.dueAt} / 1000, 'unixepoch', ${`${-tzOffset} minutes`})`
  const rows = db
    .select({ day, count: sql<number>`count(*)` })
    .from(vocabEntry)
    .innerJoin(book, eq(book.id, vocabEntry.bookId))
    .where(
      and(
        vocabConditions(userId, scope),
        isNotNull(vocabEntry.dueAt),
        lt(vocabEntry.dueAt, new Date(now + FORECAST_DAYS * DAY_MS))
      )
    )
    .groupBy(day)
    .all()
  const counts = new Map<string, number>()
  for (const row of rows) {
    const key = row.day < today ? today : row.day
    counts.set(key, (counts.get(key) ?? 0) + row.count)
  }
  return Array.from({ length: FORECAST_DAYS }, (_, i) => {
    const key = localDay(now + i * DAY_MS, tzOffset)
    return { day: key, count: counts.get(key) ?? 0 }
  })
}

function progress(userId: string, scope: Scope) {
  const rows = db
    .select({
      bookId: book.id,
      title: book.title,
      status: vocabEntry.status,
      count: sql<number>`count(*)`,
    })
    .from(vocabEntry)
    .innerJoin(book, eq(book.id, vocabEntry.bookId))
    .where(vocabConditions(userId, scope))
    .groupBy(book.id, vocabEntry.status)
    .orderBy(asc(book.title))
    .all()
  const books = new Map<string, { bookId: string; title: string } & Record<VocabStatus, number>>()
  for (const { bookId, title, status, count } of rows) {
    const entry = books.get(bookId) ?? { bookId, title, new: 0, learning: 0, known: 0 }
    entry[status] = count
    books.set(bookId, entry)
  }
  return [...books.values()]
}

export function studySummary(
  userId: string,
  scope: Scope,
  {
    tzOffset = 0,
    days = 30,
    now = Date.now(),
  }: { tzOffset?: number; days?: number; now?: number } = {}
) {
  const day = sql<string>`date(${quizAttempt.createdAt} / 1000, 'unixepoch', ${`${-tzOffset} minutes`})`
  const counts = {
    reviews: sql<number>`count(*)`,
    correct: sql<number>`coalesce(sum(${quizAttempt.correct}), 0)`,
  }
  const totals = db
    .select({ ...counts, words: sql<number>`count(distinct ${quizAttempt.vocabId})` })
    .from(quizAttempt)
    .innerJoin(vocabEntry, eq(vocabEntry.id, quizAttempt.vocabId))
    .innerJoin(book, eq(book.id, vocabEntry.bookId))
    .where(vocabConditions(userId, scope))
    .get()
  const perDay = db
    .select({ day, ...counts })
    .from(quizAttempt)
    .innerJoin(vocabEntry, eq(vocabEntry.id, quizAttempt.vocabId))
    .innerJoin(book, eq(book.id, vocabEntry.bookId))
    .where(vocabConditions(userId, scope))
    .groupBy(day)
    .orderBy(desc(day))
    .all()
  const today = localDay(now, tzOffset)
  const since = localDay(now - (days - 1) * DAY_MS, tzOffset)
  return {
    reviews: totals?.reviews ?? 0,
    correct: totals?.correct ?? 0,
    words: totals?.words ?? 0,
    streak: streakOf(
      perDay.map((d) => d.day),
      today
    ),
    today,
    days: perDay.filter((d) => d.day >= since).reverse(),
    due: dueCounts(userId, scope, { now, tzOffset }),
    forecast: forecast(userId, scope, now, tzOffset),
    books: progress(userId, scope),
  }
}
