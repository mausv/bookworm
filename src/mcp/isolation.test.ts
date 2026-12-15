import fs from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { setupTestDb } from '@/test/db'

const { db, schema, insertUser, insertBook, insertHighlight } = await setupTestDb()
const { jsonDump } = await import('@/lib/export')
const { importContent } = await import('@/lib/import')
const { upsertLore } = await import('@/lib/lore')
const { setSeries } = await import('@/lib/series')
const { createMcpServer } = await import('./server')

const victim = insertUser().id
const attacker = insertUser().id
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
upsertLore(victim, { bookId: book.id, name: 'Kelsier', kind: 'character', body: 'The Survivor.' })
const seriesId = setSeries(victim, 'Secret Saga', [book.id]).seriesId

const own = insertBook(attacker, { title: 'Mine' })
const ownHighlight = insertHighlight(own.id, { text: 'my own line', type: 'quote' })

function snapshot() {
  const { exportedAt, ...dump } = jsonDump(victim)
  return dump
}
const before = snapshot()

const client = new Client({ name: 'test', version: '1.0.0' })
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
await createMcpServer(attacker).connect(serverTransport)
await client.connect(clientTransport)

async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args })
  return { isError: result.isError === true, text: JSON.stringify(result) }
}

afterAll(() => {
  expect(snapshot()).toEqual(before)
})

describe('MCP tools called with another user’s ids', () => {
  const SECRETS = [book.title, highlight.text, 'a secret meaning', 'The Survivor', chapter.title]

  it.each([
    ['list_books', {}],
    ['search_highlights', { book_id: book.id }],
    ['search_highlights', { chapter_id: chapter.id }],
    ['search_highlights', { query: highlight.text.slice(0, 4) }],
    ['get_vocab', { book_id: book.id }],
    ['get_vocab', { chapter_id: chapter.id }],
    ['get_lore', { book_id: book.id }],
    ['get_lore', { book_id: book.id, up_to_chapter_id: chapter.id }],
    ['get_recent', { since: '2000-01-01T00:00:00Z' }],
  ])('%s %o returns nothing of theirs', async (name, args) => {
    const { isError, text } = await call(name, args)
    expect(isError).toBe(false)
    for (const secret of SECRETS) expect(text).not.toContain(secret)
  })

  it.each([
    ['get_book', { book_id: book.id }],
    ['get_lore', { series_id: seriesId }],
    ['export_book_markdown', { book_id: book.id }],
    ['add_highlight', { book_id: book.id, text: 'planted', type: 'quote' }],
    ['add_note', { highlight_id: highlight.id, note: 'hijacked' }],
    ['upsert_lore_entry', { book_id: book.id, name: 'Planted', kind: 'other' }],
  ])('%s is refused', async (name, args) => {
    const { isError, text } = await call(name, args)
    expect(isError).toBe(true)
    for (const secret of SECRETS) expect(text).not.toContain(secret)
  })

  it.each([
    [
      'add_definitions',
      { entries: [{ vocab_id: vocab.id, definition: 'hijacked', term: 'hijacked' }] },
      '"updated":0',
    ],
    [
      'set_translations',
      { translations: [{ vocab_id: vocab.id, translation: 'hijacked' }] },
      '"updated":0',
    ],
    [
      'add_explanations',
      { entries: [{ highlight_id: highlight.id, explanation: 'hijacked' }] },
      '"updated":0',
    ],
    ['classify_highlight', { highlight_ids: [highlight.id], type: 'quote' }, '"updated":0'],
    ['add_tags', { highlight_ids: [highlight.id], tags: ['x'] }, '"tagged":0'],
    ['set_vocab_status', { vocab_ids: [vocab.id], status: 'known' }, '"updated":0'],
    ['set_series', { series: 'Hijacked', book_ids: [book.id] }, '"updated":0'],
    ['set_series', { series: null, book_ids: [book.id] }, '"updated":0'],
  ])('%s changes nothing', async (name, args, expected) => {
    const { text } = await call(name, args)
    expect(text).toContain(expected)
    expect(text).not.toContain('a secret meaning')
  })

  it('links only the caller’s highlights to lore', async () => {
    const { text } = await call('upsert_lore_entry', {
      book_id: own.id,
      name: 'Borrowed',
      kind: 'other',
      highlight_ids: [highlight.id, ownHighlight.id],
    })
    expect(text).toContain(ownHighlight.id)
    expect(text).not.toContain(highlight.id)
  })
})
