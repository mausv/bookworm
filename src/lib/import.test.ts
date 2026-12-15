import fs from 'node:fs'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { appleBooksDatabases, koboDatabase } from '@/importers/fixtures/databases'
import { setupTestDb } from '@/test/db'

const { db, schema, insertUser } = await setupTestDb()
const userId = insertUser().id
const { addHighlight, importContent, importFiles } = await import('./import')
const { setColorMapping } = await import('./colors')

const fixture = (name: string) =>
  fs.readFileSync(new URL(`../importers/fixtures/${name}`, import.meta.url), 'utf8')

function highlightByText(text: string) {
  return db.select().from(schema.highlight).where(eq(schema.highlight.text, text)).get()
}

const first = importContent(userId, fixture('kindle-notebook.html'))

describe('importContent', () => {
  it('detects the format and reports added highlights per book', () => {
    expect(first).toEqual({
      source: 'kindle-html',
      books: [
        { bookId: expect.any(String), title: 'Mistborn', added: 13, updated: 0, unchanged: 0 },
      ],
    })
  })

  it('classifies by the source color mapping', () => {
    expect(highlightByText('ruddy')?.type).toBe('vocab')
    expect(highlightByText('prelan—')?.type).toBe('lore')
    expect(
      highlightByText('lay on an actual mattress, raised on posts, with sheets and a plush')?.type
    ).toBe('quote')
    expect(highlightByText('she gasped in pain despite herself.')?.type).toBe('unclassified')
  })

  it('creates chapters in reading order', () => {
    const chapters = db.select().from(schema.chapter).orderBy(schema.chapter.position).all()
    expect(chapters.map((c) => c.title)).toEqual([
      'Preface',
      'Prologue',
      'Chapter 1',
      'Chapter 6',
      'Chapter 8',
      'Chapter 9',
    ])
  })

  it('creates vocab entries, using my note as the definition', () => {
    const hale = highlightByText('hale')
    const vocab = db
      .select()
      .from(schema.vocabEntry)
      .where(eq(schema.vocabEntry.id, hale?.vocabId ?? ''))
      .get()
    expect(vocab).toMatchObject({
      term: 'hale',
      definition: 'healthy, of sound mind',
      definitionBy: 'me',
      status: 'new',
    })
    const tropes = db
      .select()
      .from(schema.vocabEntry)
      .where(eq(schema.vocabEntry.id, highlightByText('tropes,')?.vocabId ?? ''))
      .get()
    expect(tropes).toMatchObject({ term: 'tropes', definition: null, definitionBy: null })
  })

  it('is idempotent on re-import', () => {
    const again = importContent(userId, fixture('kindle-notebook.html'))
    expect(again).toMatchObject({ books: [{ added: 0, updated: 0, unchanged: 13 }] })
    expect(db.select().from(schema.book).all()).toHaveLength(1)
  })

  it('merges clippings into the same book and highlight', () => {
    const result = importContent(userId, fixture('clippings-edge.txt'))
    if ('error' in result) throw new Error(result.error)
    const mistborn = result.books.find((b) => b.title === 'Mistborn')
    expect(mistborn?.bookId).toBe(first && 'books' in first ? first.books[0].bookId : undefined)
    expect(highlightByText('ruddy')).toMatchObject({
      source: 'kindle-html',
      page: '12',
      type: 'vocab',
    })
  })

  it('keeps clippings without a color unclassified', () => {
    expect(highlightByText('remember to look up Lord Ruler')).toMatchObject({
      type: 'unclassified',
      source: 'clippings',
      color: null,
    })
  })

  it('applies color mapping overrides', () => {
    setColorMapping(userId, 'kindle-html', 'pink', 'quote')
    const html = fixture('kindle-notebook.html').replace('Mistborn (Brandon', 'Elantris (Brandon')
    importContent(userId, html)
    const pink = db.select().from(schema.highlight).where(eq(schema.highlight.color, 'pink')).all()
    expect(pink.map((h) => h.type).sort()).toEqual(['quote', 'unclassified'])
  })

  it('fills the type of an unclassified highlight when a colored copy arrives', () => {
    const clipped = importContent(
      userId,
      'Warbreaker (Brandon Sanderson)\n- Your Highlight on Location 10-10 | Added on Monday, January 1, 2024 1:00:00 PM\n\nverdant\n==========\n'
    )
    expect(clipped).toMatchObject({ books: [{ added: 1 }] })
    const html = fixture('kindle-notebook.html')
      .replace('Mistborn (Brandon Sanderson) (Z-Library)', 'Warbreaker')
      .replace(
        'Location 121\n</div>\n<div class="noteText">\ntropes,',
        'Location 10\n</div>\n<div class="noteText">\nverdant'
      )
    importContent(userId, html)
    expect(highlightByText('verdant')).toMatchObject({ type: 'vocab', color: 'yellow' })
  })

  it('rejects unknown formats', () => {
    expect(importContent(userId, 'just some text')).toEqual({ error: 'Unrecognized file format' })
  })
})

describe('highlights that only have a page', () => {
  const notebook = (...entries: [where: string, text: string][]) =>
    '<div class="bookTitle">Dune</div><div class="authors">Frank Herbert</div>' +
    entries
      .map(
        ([where, text]) =>
          `<div class="noteHeading">Highlight (<span class="annotation_yellow">yellow</span>) - ${where}</div><div class="noteText">${text}</div>`
      )
      .join('')
  const rows = (text: string) =>
    db.select().from(schema.highlight).where(eq(schema.highlight.text, text)).all()

  it('merge into the copy that has a location', () => {
    importContent(userId, notebook(['Chapter 1 > Location 50', 'melange']))
    const paged = notebook(['Chapter 1 > Page 7', 'melange'])
    expect(importContent(userId, paged)).toMatchObject({ books: [{ added: 0, updated: 1 }] })
    expect(rows('melange')).toMatchObject([{ locStart: 50, page: '7' }])
    expect(importContent(userId, paged)).toMatchObject({ books: [{ added: 0, unchanged: 1 }] })
  })

  it('take the location when the located copy arrives later', () => {
    const paged = notebook(['Page 9', 'kanly'])
    const located = notebook(['Location 90', 'kanly'])
    expect(importContent(userId, paged)).toMatchObject({ books: [{ added: 1 }] })
    expect(importContent(userId, located)).toMatchObject({ books: [{ added: 0, updated: 1 }] })
    expect(rows('kanly')).toMatchObject([{ locStart: 90, page: '9', dedupKey: 'kanly@90' }])
    expect(importContent(userId, located)).toMatchObject({ books: [{ unchanged: 1 }] })
    expect(importContent(userId, paged)).toMatchObject({ books: [{ unchanged: 1 }] })
    expect(rows('kanly')).toHaveLength(1)
  })

  it('stay separate when the same text is highlighted on two pages', () => {
    const twice = notebook(['Page 3', 'crysknife'], ['Page 8', 'crysknife'])
    expect(importContent(userId, twice)).toMatchObject({ books: [{ added: 2 }] })
    expect(importContent(userId, twice)).toMatchObject({ books: [{ unchanged: 2 }] })
  })
})

describe('Readest import', () => {
  it('maps Readest colors and dedupes on the CFI', () => {
    const json = fixture('readest-annotations.json')
    expect(importContent(userId, json)).toMatchObject({
      source: 'readest',
      books: [{ title: 'The Way of Kings', added: 5 }],
    })
    expect(highlightByText('spren')?.type).toBe('vocab')
    expect(highlightByText('Roshar')?.type).toBe('lore')
    expect(highlightByText('highstorm')).toMatchObject({ type: 'quote', color: '#ff8800' })
    expect(highlightByText('chasmfiend')?.type).toBe('unclassified')
    expect(importContent(userId, json)).toMatchObject({ books: [{ added: 0, unchanged: 5 }] })
  })
})

describe('KOReader import', () => {
  it('maps KOReader colors and dedupes on the xpointer', () => {
    const json = fixture('koreader-highlights.json')
    expect(importContent(userId, json)).toMatchObject({
      source: 'koreader',
      books: [{ title: 'The Hero of Ages', added: 5 }],
    })
    expect(highlightByText('kandra')?.type).toBe('vocab')
    expect(highlightByText('the Well of Ascension')?.type).toBe('lore')
    expect(highlightByText('obligator')).toMatchObject({ type: 'unclassified', color: 'lighten' })
    expect(importContent(userId, json)).toMatchObject({ books: [{ added: 0, unchanged: 5 }] })
  })
})

describe('importFiles', () => {
  const apple = appleBooksDatabases()
  const files = {
    kobo: { name: 'KoboReader.sqlite', bytes: koboDatabase() },
    annotations: { name: 'AEAnnotation_v10312011_1727_local.sqlite', bytes: apple.annotations },
    library: { name: 'BKLibrary-1-091020131601.sqlite', bytes: apple.library },
  }

  it('imports a Kobo database, classifying by the Kobo colors, and is idempotent', () => {
    expect(importFiles(userId, [files.kobo])).toMatchObject([
      {
        file: 'KoboReader.sqlite',
        source: 'kobo',
        books: [
          { title: 'Mistborn: Secret History', added: 1 },
          { title: 'The Well of Ascension', added: 3 },
        ],
      },
    ])
    expect(highlightByText('atium')).toMatchObject({ type: 'vocab', chapterId: expect.any(String) })
    expect(highlightByText('There’s always another secret.')?.type).toBe('quote')
    expect(highlightByText('the Deepness')?.type).toBe('lore')
    expect(highlightByText('the Well')).toMatchObject({ type: 'unclassified', color: 'green' })
    expect(importFiles(userId, [files.kobo])).toMatchObject([
      { books: [{ unchanged: 1 }, { unchanged: 3 }] },
    ])
  })

  it('imports the Apple Books annotation and library databases together', () => {
    const [result] = importFiles(userId, [files.annotations, files.library])
    expect(result).toMatchObject({
      file: 'AEAnnotation_v10312011_1727_local.sqlite + BKLibrary-1-091020131601.sqlite',
      source: 'apple-books',
      books: [{ title: 'The Alloy of Law', added: 5 }],
    })
    expect(highlightByText('coinshot')?.type).toBe('vocab')
    expect(highlightByText('Sometimes, the right thing is the wrong thing.')?.type).toBe('quote')
    expect(highlightByText('Elendel Basin')?.type).toBe('lore')
    expect(importFiles(userId, [files.library, files.annotations])).toMatchObject([
      { books: [{ added: 0, unchanged: 5 }] },
    ])
  })

  it('fails an Apple annotation database uploaded without its library', () => {
    expect(importFiles(userId, [files.annotations])).toEqual([
      {
        file: 'AEAnnotation_v10312011_1727_local.sqlite',
        error: 'Upload the Apple Books library (BKLibrary…sqlite) together with this file',
      },
    ])
  })

  it('reads text files as UTF-8 and rejects unknown or broken databases', () => {
    const header = Buffer.from('SQLite format 3\0')
    const broken = Buffer.concat([header, Buffer.alloc(200, 7)])
    const results = importFiles(
      userId,
      [
        { name: 'notes.txt', bytes: Buffer.from('nothing here') },
        { name: 'broken.sqlite', bytes: broken },
        { name: 'KoboReader.sqlite', bytes: files.kobo.bytes },
      ],
      'apple-books'
    )
    expect(results).toEqual([
      { file: 'notes.txt', error: 'Unrecognized file format' },
      { file: 'broken.sqlite', error: 'Unreadable SQLite database' },
      { file: 'KoboReader.sqlite', error: 'Unrecognized file format' },
    ])
    const [readest] = importFiles(userId, [
      { name: 'annotations.json', bytes: Buffer.from(fixture('readest-annotations.json')) },
    ])
    expect(readest).toMatchObject({ file: 'annotations.json', source: 'readest' })
  })
})

describe('addHighlight', () => {
  it('creates a book with its language and a chapter for a hand-added word', () => {
    const result = addHighlight(userId, {
      book: { title: 'Pedro Páramo', author: 'Juan Rulfo', language: 'es' },
      text: 'tolvanera',
      type: 'vocab',
      chapter: 'Capítulo 1',
      note: 'remolino de polvo',
    })
    expect(result).toMatchObject({
      created: true,
      highlight: { text: 'tolvanera', type: 'vocab', chapter: 'Capítulo 1', source: 'manual' },
    })
    const book = db.select().from(schema.book).where(eq(schema.book.title, 'Pedro Páramo')).get()
    expect(book?.language).toBe('es')
    const vocab = db
      .select()
      .from(schema.vocabEntry)
      .where(eq(schema.vocabEntry.term, 'tolvanera'))
      .get()
    expect(vocab).toMatchObject({
      definition: 'remolino de polvo',
      definitionBy: 'me',
      language: 'es',
    })
  })

  it('reuses the book by title and author, and returns an existing identical highlight', () => {
    const again = addHighlight(userId, {
      book: { title: 'pedro páramo', author: 'Juan Rulfo' },
      text: 'tolvanera',
      type: 'vocab',
    })
    expect(again).toMatchObject({ created: false })
    expect(
      db.select().from(schema.book).where(eq(schema.book.title, 'Pedro Páramo')).all()
    ).toHaveLength(1)
  })

  it("refuses another user's book", () => {
    const stranger = insertUser().id
    const book = db.select().from(schema.book).where(eq(schema.book.title, 'Pedro Páramo')).get()
    expect(addHighlight(stranger, { bookId: book?.id, text: 'x', type: 'quote' })).toEqual({
      error: 'Book not found',
    })
  })
})
