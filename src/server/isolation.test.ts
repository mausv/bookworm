import fs from 'node:fs'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { setupTestDb } from '@/test/db'

const { db, schema, insertUser, insertBook, insertHighlight } = await setupTestDb()
const { createApiKey } = await import('@/lib/api-keys')
const { jsonDump } = await import('@/lib/export')
const { importContent } = await import('@/lib/import')
const { upsertLore } = await import('@/lib/lore')
const { setSeries } = await import('@/lib/series')
const { createApp } = await import('./app')

const app = createApp()
const victim = insertUser().id
const attacker = insertUser().id
const victimKey = createApiKey(victim, 'Victim')
const attackerKey = createApiKey(attacker, 'Attacker').key

importContent(
  victim,
  fs.readFileSync(new URL('../importers/fixtures/kindle-notebook.html', import.meta.url), 'utf8')
)
const theirs = jsonDump(victim)
const book = theirs.books[0]
const chapter = theirs.chapters[0]
const highlight = theirs.highlights[0]
const vocab = theirs.vocab[0]
db.update(schema.vocabEntry)
  .set({ definition: 'a secret meaning' })
  .where(eq(schema.vocabEntry.id, vocab.id))
  .run()
const lore = upsertLore(victim, {
  bookId: book.id,
  name: 'Kelsier',
  kind: 'character',
  body: 'The Survivor.',
  highlightIds: [highlight.id],
})
if (!('lore' in lore) || !lore.lore) throw new Error('lore setup failed')
const loreId = lore.lore.id
const seriesId = setSeries(victim, 'Secret Saga', [book.id]).seriesId

const own = insertBook(attacker, { title: 'Mine' })
const ownHighlight = insertHighlight(own.id, { text: 'my own line', type: 'quote' })

function snapshot() {
  const { exportedAt, ...dump } = jsonDump(victim)
  const attempts = db.select().from(schema.quizAttempt).all()
  return { dump, attempts }
}
const before = snapshot()

function call(path: string, method = 'GET', body?: unknown) {
  return app.request(`http://localhost:3000/api${path}`, {
    method,
    headers: {
      authorization: `Bearer ${attackerKey}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function body(path: string, method = 'GET', json?: unknown) {
  const res = await call(path, method, json)
  return { status: res.status, text: await res.text() }
}

afterAll(() => {
  expect(snapshot()).toEqual(before)
})

describe('reading another user’s library', () => {
  const SECRETS = [
    book.title,
    highlight.text,
    'a secret meaning',
    'The Survivor',
    chapter.title,
    'Secret Saga',
  ]

  it.each([
    `/books/${book.id}`,
    `/highlights/${highlight.id}`,
    `/vocab/${vocab.id}`,
    `/export/books/${book.id}/markdown`,
    `/series/${seriesId}`,
    `/series/${seriesId}/lore`,
  ])('404s on %s', async (path) => {
    expect((await call(path)).status).toBe(404)
  })

  it.each([
    '/books',
    '/series',
    `/books/${book.id}/lore?upTo=${chapter.id}`,
    `/books/${book.id}/tags`,
    `/books/${book.id}/lore`,
    `/highlights?bookId=${book.id}`,
    `/highlights?chapterId=${chapter.id}`,
    `/highlights?q=${encodeURIComponent(highlight.text.slice(0, 4))}`,
    `/vocab?bookId=${book.id}`,
    `/vocab?chapterId=${chapter.id}`,
    `/quiz?bookId=${book.id}&count=50`,
    `/quiz?chapterId=${chapter.id}`,
    `/quiz/match?bookId=${book.id}`,
    `/history?bookId=${book.id}`,
    '/history',
    `/reviews/due?bookId=${book.id}`,
    `/reviews/queue?bookId=${book.id}`,
    '/reviews/queue',
    `/export/vocab.tsv?bookId=${book.id}`,
    '/export/json',
    '/api-keys',
    '/connections',
  ])('leaks nothing through %s', async (path) => {
    const { status, text } = await body(path)
    expect(status).toBe(200)
    for (const secret of SECRETS) expect(text).not.toContain(secret)
    expect(text).not.toContain(book.id)
    expect(text).not.toContain(victimKey.id)
  })
})

describe('changing another user’s library', () => {
  it.each([
    ['PATCH', `/books/${book.id}`, { title: 'Hijacked' }],
    ['PATCH', `/books/${book.id}`, { series: 'Hijacked', seriesPosition: 9 }],
    ['PATCH', `/series/${seriesId}`, { name: 'Hijacked' }],
    ['DELETE', `/series/${seriesId}`, undefined],
    ['DELETE', `/books/${book.id}`, undefined],
    ['PATCH', `/highlights/${highlight.id}`, { note: 'hijacked', tags: ['x'] }],
    ['DELETE', `/highlights/${highlight.id}`, undefined],
    ['POST', '/highlights', { bookId: book.id, text: 'planted', type: 'quote' }],
    ['PATCH', `/vocab/${vocab.id}`, { definition: 'hijacked', status: 'known' }],
    ['POST', '/vocab/define', { bookId: book.id }],
    ['POST', '/lore', { bookId: book.id, name: 'Planted', kind: 'other' }],
    ['PATCH', `/lore/${loreId}`, { body: 'hijacked' }],
    ['DELETE', `/lore/${loreId}`, undefined],
    ['DELETE', `/lore/${loreId}/highlights/${highlight.id}`, undefined],
    [
      'POST',
      '/quiz/answer',
      { vocabId: vocab.id, mode: 'typed', direction: 'term', answer: vocab.term },
    ],
    ['DELETE', `/api-keys/${victimKey.id}`, undefined],
  ])('%s %s is refused', async (method, path, json) => {
    const { status, text } = await body(path, method, json)
    expect(status).toBe(404)
    expect(text).not.toContain('a secret meaning')
  })

  it('ignores foreign ids in bulk calls', async () => {
    const classify = await call('/highlights/classify', 'POST', {
      ids: [highlight.id],
      type: 'quote',
    })
    expect(await classify.json()).toEqual({ updated: 0 })
    const tag = await call('/highlights/tags', 'POST', { ids: [highlight.id], tags: ['x'] })
    expect(await tag.json()).toEqual({ tagged: 0 })
    const reviews = await call('/reviews', 'POST', {
      reviews: [{ vocabId: vocab.id, mode: 'card', grade: 'good' }],
    })
    expect(await reviews.json()).toEqual({ recorded: 0 })
  })

  it('does not link foreign highlights to the caller’s lore', async () => {
    const res = await call('/lore', 'POST', {
      bookId: own.id,
      name: 'Borrowed',
      kind: 'other',
      highlightIds: [highlight.id, ownHighlight.id],
    })
    const { lore: created } = await res.json()
    expect(created.highlights.map((h: { id: string }) => h.id)).toEqual([ownHighlight.id])
  })

  it('keeps series separate even when they share a name', async () => {
    const res = await call(`/books/${own.id}`, 'PATCH', { series: 'Secret Saga' })
    const { book: mine } = await res.json()
    expect(mine.series).toBe('Secret Saga')
    expect(mine.seriesId).not.toBe(seriesId)
    const { lore: shared } = await (await call(`/series/${mine.seriesId}/lore`)).json()
    expect(JSON.stringify(shared)).not.toContain('The Survivor')
  })

  it('does not file the caller’s highlight under a foreign chapter', async () => {
    const res = await call(`/highlights/${ownHighlight.id}`, 'PATCH', { chapterId: chapter.id })
    expect(res.status).toBe(404)
    const { highlight: mine } = await (await call(`/highlights/${ownHighlight.id}`)).json()
    expect(mine).toMatchObject({ chapterId: null, chapter: null })
  })
})
