import fs from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { appleBooksDatabases, koboDatabase } from '@/importers/fixtures/databases'
import { setupTestDb } from '@/test/db'

const { insertUser } = await setupTestDb()
const { createApiKey } = await import('@/lib/api-keys')
const { createApp } = await import('./app')

const app = createApp()
const { key } = createApiKey(insertUser().id, 'Script')
const fixture = (name: string) =>
  fs.readFileSync(new URL(`../importers/fixtures/${name}`, import.meta.url), 'utf8')

function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${key}`)
  return app.request(`http://localhost:3000${path}`, { ...init, headers })
}

function json(method: string, path: string, body: unknown) {
  return call(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('public endpoints', () => {
  it('reports health', async () => {
    expect(await (await app.request('/healthz')).json()).toEqual({ ok: true })
  })

  it('forbids framing and content sniffing', async () => {
    const res = await app.request('/api/books')
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('rejects API calls without a session or key', async () => {
    expect((await app.request('/api/books')).status).toBe(401)
    const bad = await app.request('/api/books', { headers: { authorization: 'Bearer bkw_nope' } })
    expect(bad.status).toBe(401)
  })
})

describe('POST /api/import', () => {
  it('imports a raw request body, as curl --data-binary sends it', async () => {
    const res = await call('/api/import', { method: 'POST', body: fixture('kindle-notebook.html') })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      results: [{ file: 'body', source: 'kindle-html', books: [{ title: 'Mistborn', added: 13 }] }],
    })
  })

  it('imports multipart uploads', async () => {
    const form = new FormData()
    form.append('file', new File([fixture('clippings-edge.txt')], 'My Clippings.txt'))
    form.append('file', new File(['nothing here'], 'notes.txt'))
    const res = await call('/api/import', { method: 'POST', body: form })
    const { results } = await res.json()
    expect(res.status).toBe(200)
    expect(results[0]).toMatchObject({ file: 'My Clippings.txt', source: 'clippings' })
    expect(results[1]).toEqual({ file: 'notes.txt', error: 'Unrecognized file format' })
  })

  it('fails with 422 when nothing imports and 400 for an unknown source', async () => {
    expect((await call('/api/import', { method: 'POST', body: 'nope' })).status).toBe(422)
    const res = await call('/api/import?source=nook', { method: 'POST', body: 'x' })
    expect(res.status).toBe(400)
  })

  it('imports a raw SQLite body, as curl --data-binary @KoboReader.sqlite sends it', async () => {
    const res = await call('/api/import?source=kobo', {
      method: 'POST',
      body: new Uint8Array(koboDatabase()),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      results: [{ file: 'body', source: 'kobo', books: [{ added: 1 }, { added: 3 }] }],
    })
  })

  it('imports the Apple Books databases uploaded together', async () => {
    const { annotations, library } = appleBooksDatabases()
    const form = new FormData()
    form.append('file', new File([new Uint8Array(annotations)], 'AEAnnotation.sqlite'))
    form.append('file', new File([new Uint8Array(library)], 'BKLibrary.sqlite'))
    const res = await call('/api/import', { method: 'POST', body: form })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      results: [
        {
          file: 'AEAnnotation.sqlite + BKLibrary.sqlite',
          source: 'apple-books',
          books: [{ title: 'The Alloy of Law', added: 5 }],
        },
      ],
    })
  })

  it('fails with 422 when the Apple Books library is missing', async () => {
    const form = new FormData()
    form.append('file', new File([new Uint8Array(appleBooksDatabases().annotations)], 'AE.sqlite'))
    const res = await call('/api/import', { method: 'POST', body: form })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      results: [
        {
          file: 'AE.sqlite',
          error: 'Upload the Apple Books library (BKLibrary…sqlite) together with this file',
        },
      ],
    })
  })
})

describe('books, highlights and vocab', () => {
  it('lists books and gets one with chapters', async () => {
    const { books } = await (await call('/api/books')).json()
    const mistborn = books.find((b: { title: string }) => b.title === 'Mistborn')
    expect(mistborn.counts.vocab).toBeGreaterThan(0)
    const { book } = await (await call(`/api/books/${mistborn.id}`)).json()
    expect(book.chapters[0].title).toBe('Preface')
    expect((await call('/api/books/nope')).status).toBe(404)
  })

  it('filters highlights by type and classifies them', async () => {
    const { items } = await (await call('/api/highlights?type=unclassified&limit=1')).json()
    expect(items).toHaveLength(1)
    const res = await json('POST', '/api/highlights/classify', { ids: [items[0].id], type: 'lore' })
    expect(await res.json()).toEqual({ updated: 1 })
    const { highlight } = await (await call(`/api/highlights/${items[0].id}`)).json()
    expect(highlight.type).toBe('lore')
  })

  it('validates highlight updates', async () => {
    const { items } = await (await call('/api/highlights?limit=1')).json()
    expect((await json('PATCH', `/api/highlights/${items[0].id}`, { type: 'nope' })).status).toBe(
      400
    )
    const ok = await json('PATCH', `/api/highlights/${items[0].id}`, {
      note: 'mine',
      tags: ['ash'],
    })
    expect((await ok.json()).highlight).toMatchObject({ note: 'mine', tags: ['ash'] })
  })

  it('updates vocab definitions and synonyms', async () => {
    const { items } = await (await call('/api/vocab?missingDefinition=true&limit=1')).json()
    const res = await json('PATCH', `/api/vocab/${items[0].id}`, {
      definition: 'a common theme',
      status: 'learning',
      synonyms: 'motif, cliché',
      antonyms: null,
    })
    expect((await res.json()).vocab).toMatchObject({
      definition: 'a common theme',
      status: 'learning',
      synonyms: 'motif, cliché',
      antonyms: null,
    })
  })
})

describe('lore', () => {
  it('upserts and lists lore for a book', async () => {
    const { books } = await (await call('/api/books')).json()
    const bookId = books[0].id
    const res = await json('POST', '/api/lore', { bookId, name: 'Kelsier', kind: 'character' })
    expect((await res.json()).created).toBe(true)
    const { lore } = await (await call(`/api/books/${bookId}/lore?kind=character`)).json()
    expect(lore.map((e: { name: string }) => e.name)).toEqual(['Kelsier'])
  })
})

describe('series', () => {
  it('puts books in a series and reads its lore up to a chapter', async () => {
    const { books } = await (await call('/api/books')).json()
    const mistborn = books.find((b: { title: string }) => b.title === 'Mistborn')
    const patched = await json('PATCH', `/api/books/${mistborn.id}`, {
      series: 'Mistborn',
      seriesPosition: 1,
    })
    const { book } = await patched.json()
    expect(book).toMatchObject({ series: 'Mistborn', seriesPosition: 1 })
    const { series } = await (await call('/api/series')).json()
    expect(series).toEqual([
      { id: book.seriesId, name: 'Mistborn', books: [expect.objectContaining({ id: book.id })] },
    ])
    const detail = await (await call(`/api/series/${book.seriesId}`)).json()
    expect(detail.series.books[0].chapters[0].title).toBe('Preface')

    const preface = book.chapters[0].id
    const all = await (await call(`/api/series/${book.seriesId}/lore`)).json()
    expect(all.lore.map((e: { name: string }) => e.name)).toContain('Kelsier')
    const early = await call(
      `/api/series/${book.seriesId}/lore?upToBook=${book.id}&upToChapter=${preface}`
    )
    expect((await early.json()).lore[0].parts[0]).toMatchObject({ spoiler: true, highlights: [] })
    const inBook = await (await call(`/api/books/${book.id}/lore?upTo=${preface}`)).json()
    expect(inBook.lore[0]).toMatchObject({ name: 'Kelsier', spoiler: true })
  })

  it('renames and deletes a series', async () => {
    const { series } = await (await call('/api/series')).json()
    const renamed = await json('PATCH', `/api/series/${series[0].id}`, { name: 'Mistborn Era 1' })
    expect((await renamed.json()).series.name).toBe('Mistborn Era 1')
    expect((await json('PATCH', `/api/series/${series[0].id}`, { name: '' })).status).toBe(400)
    expect((await call(`/api/series/${series[0].id}`, { method: 'DELETE' })).status).toBe(200)
    expect((await call(`/api/series/${series[0].id}`)).status).toBe(404)
    expect((await (await call('/api/books')).json()).books[0].series).toBeNull()
  })
})

describe('settings', () => {
  it('overrides a color mapping and resets it', async () => {
    const set = await json('PUT', '/api/colors', {
      source: 'kindle-html',
      color: 'pink',
      type: 'quote',
    })
    const { mappings } = await set.json()
    expect(mappings).toContainEqual({ color: 'pink', type: 'quote', isDefault: false })
    const reset = await json('PUT', '/api/colors', {
      source: 'kindle-html',
      color: 'pink',
      type: null,
    })
    expect((await reset.json()).mappings).toContainEqual({
      color: 'pink',
      type: 'unclassified',
      isDefault: true,
    })
  })

  it('creates and revokes API keys', async () => {
    const created = await (await json('POST', '/api/api-keys', { name: 'Laptop' })).json()
    expect(created.key).toMatch(/^bkw_/)
    expect((await call(`/api/api-keys/${created.id}`, { method: 'DELETE' })).status).toBe(200)
  })
})

describe('quiz and exports', () => {
  it('builds a quiz and records answers', async () => {
    const { items } = await (await call('/api/vocab?limit=200')).json()
    for (const [i, v] of items.slice(0, 4).entries()) {
      await json('PATCH', `/api/vocab/${v.id}`, { definition: `meaning ${i}` })
    }
    const { questions } = await (await call('/api/quiz?count=3&mode=choice')).json()
    expect(questions).toHaveLength(3)
    expect(questions[0].options).toHaveLength(4)
    const res = await json('POST', '/api/quiz/answer', {
      vocabId: questions[0].vocabId,
      mode: 'choice',
      direction: questions[0].direction,
      answer: 'definitely wrong',
    })
    expect(await res.json()).toMatchObject({ correct: false, status: 'learning' })
  })

  it('deals a matching round', async () => {
    const { pairs } = await (await call('/api/quiz/match')).json()
    expect(pairs.length).toBeGreaterThanOrEqual(4)
    expect(pairs.map((p: { answer: string }) => p.answer)).toContain('meaning 0')
    expect(pairs[0]).toEqual({
      vocabId: expect.any(String),
      term: expect.any(String),
      answer: expect.any(String),
    })
    expect((await (await call('/api/quiz/match?pair=translation')).json()).pairs).toEqual([])
  })

  it('records reviews and reports history and words to revise', async () => {
    const { items } = await (await call('/api/vocab?limit=2')).json()
    const res = await json('POST', '/api/reviews', {
      reviews: [
        { vocabId: items[0].id, mode: 'card', grade: 'again' },
        { vocabId: items[1].id, mode: 'match', grade: 'good' },
      ],
    })
    expect(await res.json()).toEqual({ recorded: 2 })
    expect(
      (await json('POST', '/api/reviews', { reviews: [{ ...items[0], grade: 'x' }] })).status
    ).toBe(400)
    expect((await json('POST', '/api/reviews', { reviews: [] })).status).toBe(400)
    const history = await (await call('/api/history?tz=300')).json()
    expect(history).toMatchObject({ reviews: expect.any(Number), streak: 1 })
    expect(history.days.at(-1).day).toBe(history.today)
    const revise = await (await call('/api/vocab?studied=true&revise=true&sort=revise')).json()
    expect(revise.items.map((v: { id: string }) => v.id)).toContain(items[0].id)
    expect(revise.items[0]).toMatchObject({ reviews: expect.any(Number) })
  })

  it('serves the due queue and its counts', async () => {
    const counts = await (await call('/api/reviews/due?tz=300')).json()
    expect(counts).toEqual({
      due: expect.any(Number),
      fresh: expect.any(Number),
      waiting: expect.any(Number),
    })
    const queue = await (await call('/api/reviews/queue')).json()
    expect(queue.items.length).toBe(Math.min(200, queue.due + queue.fresh))
    expect(queue.items[0]).toMatchObject({ term: expect.any(String), intervalDays: 0 })
    const history = await (await call('/api/history')).json()
    expect(history.forecast).toHaveLength(14)
    expect(history.books[0]).toMatchObject({ title: expect.any(String), new: expect.any(Number) })
  })

  it('downloads Markdown, TSV and JSON exports', async () => {
    const { books } = await (await call('/api/books')).json()
    const md = await call(`/api/export/books/${books[0].id}/markdown`)
    expect(md.headers.get('content-type')).toContain('text/markdown')
    expect(md.headers.get('content-disposition')).toContain('attachment')
    expect(await md.text()).toContain('---\ntitle:')
    expect(await (await call('/api/export/vocab.tsv')).text()).toMatch(/^#separator:tab/)
    expect(await (await call('/api/export/json')).json()).toMatchObject({ format: 'bookworm' })
  })
})

describe('isolation between users', () => {
  const other = createApiKey(insertUser().id, 'Other').key

  function asOther(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${other}`)
    headers.set('content-type', 'application/json')
    return app.request(`http://localhost:3000${path}`, { ...init, headers })
  }

  it("hides one user's library from another", async () => {
    const { books } = await (await call('/api/books')).json()
    const { items } = await (await call('/api/highlights?limit=1')).json()
    expect((await (await asOther('/api/books')).json()).books).toEqual([])
    expect((await asOther(`/api/books/${books[0].id}`)).status).toBe(404)
    expect((await asOther(`/api/highlights/${items[0].id}`)).status).toBe(404)
    expect((await (await asOther('/api/highlights')).json()).items).toEqual([])
    expect((await asOther(`/api/export/books/${books[0].id}/markdown`)).status).toBe(404)
  })

  it("refuses to change another user's data", async () => {
    const { items } = await (await call('/api/highlights?limit=1')).json()
    const patch = await asOther(`/api/highlights/${items[0].id}`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'hijacked' }),
    })
    expect(patch.status).toBe(404)
    const classify = await asOther('/api/highlights/classify', {
      method: 'POST',
      body: JSON.stringify({ ids: [items[0].id], type: 'quote' }),
    })
    expect(await classify.json()).toEqual({ updated: 0 })
    expect((await asOther(`/api/highlights/${items[0].id}`, { method: 'DELETE' })).status).toBe(404)
    const { highlight } = await (await call(`/api/highlights/${items[0].id}`)).json()
    expect(highlight.note).not.toBe('hijacked')
  })

  it('keeps the same book separate per user on import', async () => {
    const res = await asOther('/api/import', {
      method: 'POST',
      body: fixture('kindle-notebook.html'),
    })
    const { results } = await res.json()
    const mine = (await (await call('/api/books')).json()).books.find(
      (b: { title: string }) => b.title === 'Mistborn'
    )
    expect(results[0].books[0]).toMatchObject({ title: 'Mistborn', added: 13 })
    expect(results[0].books[0].bookId).not.toBe(mine.id)
  })
})

describe('POST /api/highlights', () => {
  it('adds a highlight to an existing book', async () => {
    const { books } = await (await call('/api/books')).json()
    const res = await json('POST', '/api/highlights', {
      bookId: books[0].id,
      text: 'A hand-typed line worth keeping.',
      type: 'quote',
      page: '42',
    })
    expect(res.status).toBe(200)
    expect((await res.json()).highlight).toMatchObject({
      source: 'manual',
      page: '42',
      type: 'quote',
    })
  })

  it('requires exactly one of bookId or book', async () => {
    expect((await json('POST', '/api/highlights', { text: 'x', type: 'quote' })).status).toBe(400)
    const both = await json('POST', '/api/highlights', {
      bookId: 'b',
      book: { title: 'T' },
      text: 'x',
      type: 'quote',
    })
    expect(both.status).toBe(400)
  })
})

describe('translation endpoints', () => {
  it('saves a hand-written translation', async () => {
    const { items } = await (await call('/api/vocab?missingTranslation=true&limit=1')).json()
    const res = await json('PATCH', `/api/vocab/${items[0].id}`, {
      translation: 'tópicos',
      translationBy: 'me',
    })
    expect((await res.json()).vocab).toMatchObject({ translation: 'tópicos', translationBy: 'me' })
  })
})

describe('dictionary and explanations', () => {
  it('looks up missing definitions on request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ status: 404 }, { status: 404 }))
    )
    try {
      const res = await json('POST', '/api/vocab/define', {})
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ defined: 0 })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('saves an explanation on a highlight and counts missing ones per book', async () => {
    const { books } = await (await call('/api/books')).json()
    const before = (await (await call(`/api/books/${books[0].id}`)).json()).book.missing
    const { items } = await (
      await call(`/api/highlights?bookId=${books[0].id}&type=quote&missingExplanation=true`)
    ).json()
    const res = await json('PATCH', `/api/highlights/${items[0].id}`, {
      explanation: 'A wry reply.',
      explanationBy: 'me',
    })
    expect((await res.json()).highlight).toMatchObject({ explanation: 'A wry reply.' })
    const after = (await (await call(`/api/books/${books[0].id}`)).json()).book.missing
    expect(after.explanations).toBe(before.explanations - 1)
  })
})
