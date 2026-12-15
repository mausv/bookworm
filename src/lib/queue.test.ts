import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { setupTestDb } from '@/test/db'

const { db, schema, insertBook, insertHighlight, insertUser } = await setupTestDb()
const userId = insertUser().id
const { studySummary } = await import('./history')
const { dueCounts, dueQueue } = await import('./queue')
const { buildQuiz } = await import('./quiz')
const { ensureVocab, updateVocab } = await import('./vocab')
const { getHighlight } = await import('./highlights')

const DAY = 24 * 60 * 60 * 1000
const now = Date.parse('2026-12-14T15:00:00Z')

const book = insertBook(userId, { title: 'Mistborn' })
const other = insertBook(userId, { title: 'Elantris' })

function addWord(bookId: string, text: string, dueInDays?: number, intervalDays = 3) {
  const h = insertHighlight(bookId, { text, type: 'vocab', locStart: text.length })
  ensureVocab(h.id)
  const vocabId = getHighlight(userId, h.id)?.vocabId
  if (!vocabId) throw new Error('vocab not created')
  updateVocab(userId, vocabId, { definition: `${text} meaning` })
  if (dueInDays !== undefined) {
    db.update(schema.vocabEntry)
      .set({
        dueAt: new Date(now + dueInDays * DAY),
        intervalDays,
        status: intervalDays >= 21 ? 'known' : 'learning',
      })
      .where(eq(schema.vocabEntry.id, vocabId))
      .run()
  }
  return vocabId
}

function firstReview(vocabId: string, at: number) {
  db.insert(schema.quizAttempt)
    .values({ vocabId, mode: 'card', correct: true, createdAt: new Date(at) })
    .run()
}

addWord(book.id, 'overdue', -5)
addWord(book.id, 'today', -0.01)
addWord(book.id, 'tomorrow', 1)
addWord(book.id, 'nextweek', 6, 30)
addWord(book.id, 'far', 40, 60)
addWord(book.id, 'fresh')
addWord(book.id, 'newer')
addWord(other.id, 'elsewhere', -1)

describe('dueCounts', () => {
  it('counts scheduled words whose time has come and the new ones allowed today', () => {
    expect(dueCounts(userId, { bookId: book.id }, { now })).toEqual({
      due: 2,
      fresh: 2,
      waiting: 0,
    })
    expect(dueCounts(userId, {}, { now })).toMatchObject({ due: 3 })
    expect(dueCounts(insertUser().id, {}, { now })).toEqual({ due: 0, fresh: 0, waiting: 0 })
  })

  it('holds new words back once today’s allowance is used across the library', () => {
    const started = Array.from({ length: 19 }, (_, i) => addWord(other.id, `started${i}`, 3))
    for (const id of started) firstReview(id, now - 60_000)
    expect(dueCounts(userId, { bookId: book.id }, { now })).toMatchObject({ fresh: 1, waiting: 1 })
    expect(dueCounts(userId, { bookId: book.id }, { now: now + DAY })).toMatchObject({
      fresh: 2,
      waiting: 0,
    })
  })

  it('starts the day at local midnight', () => {
    const lateEvening = Date.parse('2026-12-15T05:30:00Z')
    expect(dueCounts(userId, { bookId: book.id }, { now: lateEvening })).toMatchObject({ fresh: 2 })
    expect(
      dueCounts(userId, { bookId: book.id }, { now: lateEvening, tzOffset: 360 })
    ).toMatchObject({ fresh: 1 })
  })
})

describe('dueQueue', () => {
  it('lists the most overdue words first, then new ones in reading order', () => {
    const queue = dueQueue(userId, { bookId: book.id }, { now })
    expect(queue.items.map((v) => v.term)).toEqual(['overdue', 'today', 'fresh'])
    expect(queue).toMatchObject({ due: 2, fresh: 1, waiting: 1 })
  })

  it('respects the limit', () => {
    const queue = dueQueue(userId, { bookId: book.id }, { now, limit: 2 })
    expect(queue.items.map((v) => v.term)).toEqual(['overdue', 'today'])
  })
})

describe('buildQuiz', () => {
  it('asks due words first, then new ones, then the rest', () => {
    const terms = new Map(
      dueQueue(userId, { bookId: book.id }, { now: now + 100 * DAY }).items.map((v) => [
        v.id,
        v.term,
      ])
    )
    const picked = buildQuiz(userId, { bookId: book.id }, { count: 4, now }).map((q) =>
      terms.get(q.vocabId)
    )
    expect(picked.slice(0, 2).sort()).toEqual(['overdue', 'today'])
    expect(picked.slice(2).sort()).toEqual(['fresh', 'newer'])
  })
})

describe('studySummary schedule', () => {
  const summary = studySummary(userId, { bookId: book.id }, { now })

  it('forecasts two weeks, counting overdue words today', () => {
    expect(summary.forecast).toHaveLength(14)
    expect(summary.forecast.filter((d) => d.count)).toEqual([
      { day: '2026-12-14', count: 2 },
      { day: '2026-12-15', count: 1 },
      { day: '2026-12-20', count: 1 },
    ])
  })

  it('reports what is due and progress per book', () => {
    expect(summary.due).toMatchObject({ due: 2 })
    expect(summary.books).toEqual([
      { bookId: book.id, title: 'Mistborn', new: 2, learning: 3, known: 2 },
    ])
    expect(studySummary(userId, {}, { now }).books.map((b) => b.title)).toEqual([
      'Elantris',
      'Mistborn',
    ])
  })
})
