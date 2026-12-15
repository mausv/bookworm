import { describe, expect, it } from 'vitest'
import { appleBooks } from './apple-books'
import { openDatabase } from './database'
import { appleBooksDatabases } from './fixtures/databases'

const fixture = appleBooksDatabases()
const annotations = openDatabase('AEAnnotation_v10312011_1727_local.sqlite', fixture.annotations)
const library = openDatabase('BKLibrary-1-091020131601.sqlite', fixture.library)

describe('Apple Books databases', () => {
  const [result] = appleBooks.parse([annotations, library])
  const [book] = 'books' in result ? result.books : []

  it('detects both databases, even in WAL mode', () => {
    expect(appleBooks.detect(annotations)).toBe(true)
    expect(appleBooks.detect(library)).toBe(true)
  })

  it('reads the annotations together with the library', () => {
    expect(result.files).toEqual([
      'AEAnnotation_v10312011_1727_local.sqlite',
      'BKLibrary-1-091020131601.sqlite',
    ])
    expect(book).toMatchObject({ title: 'The Alloy of Law', author: 'Brandon Sanderson' })
  })

  it('translates styles to colors and keeps CFI, chapter, note and date', () => {
    expect(book.highlights.map((h) => [h.text, h.color])).toEqual([
      ['coinshot', 'yellow'],
      ['Sometimes, the right thing is the wrong thing.', 'pink'],
      ['Elendel Basin', 'blue'],
      ['Ladrian', 'green'],
      ['Roughs', 'underline'],
    ])
    expect(book.highlights[1]).toEqual({
      text: 'Sometimes, the right thing is the wrong thing.',
      color: 'pink',
      chapter: 'Chapter 1',
      cfi: 'epubcfi(/6/10[ch01]!/4/2/14,/1:0,/1:49)',
      note: 'Wax, every time',
      createdAt: new Date(Date.UTC(2001, 0, 1) + 816000200 * 1000),
    })
  })

  it('skips deleted annotations, bookmarks and books missing from the library', () => {
    const texts = book.highlights.map((h) => h.text)
    expect(texts).not.toContain('Bloody Tan')
    expect(texts).not.toContain('a book no longer in the library')
  })

  it('asks for the other database when one is missing', () => {
    expect(appleBooks.parse([annotations])).toEqual([
      {
        files: ['AEAnnotation_v10312011_1727_local.sqlite'],
        error: 'Upload the Apple Books library (BKLibrary…sqlite) together with this file',
      },
    ])
    expect(appleBooks.parse([library])).toMatchObject([
      {
        files: ['BKLibrary-1-091020131601.sqlite'],
        error: expect.stringContaining('AEAnnotation'),
      },
    ])
  })
})
