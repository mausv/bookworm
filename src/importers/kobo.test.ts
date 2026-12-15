import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { openDatabase } from './database'
import { koboDatabase } from './fixtures/databases'
import { kobo } from './kobo'

const database = openDatabase('KoboReader.sqlite', koboDatabase())

describe('KoboReader.sqlite', () => {
  const [result] = kobo.parse([database])
  const books = 'books' in result ? result.books : []

  it('detects the Kobo database by its tables', () => {
    expect(kobo.detect(database)).toBe(true)
    const other = new Database(':memory:')
    other.exec('CREATE TABLE Bookmark (BookmarkID TEXT)')
    expect(kobo.detect(openDatabase('other.sqlite', other.serialize()))).toBe(false)
  })

  it('groups highlights per book with title and author', () => {
    expect(result.files).toEqual(['KoboReader.sqlite'])
    expect(books.map((b) => [b.title, b.author, b.highlights.length])).toEqual([
      ['Mistborn: Secret History', 'Brandon Sanderson', 1],
      ['The Well of Ascension', 'Brandon Sanderson', 3],
    ])
  })

  it('skips bookmarks without text and hidden highlights', () => {
    expect(books.flatMap((b) => b.highlights.map((h) => h.text))).not.toContain('Vin')
  })

  it('reads chapter, color, note, date and a position within the chapter file', () => {
    const [atium, secret, deepness] = books[1].highlights
    expect(atium).toEqual({
      text: 'atium',
      color: 'yellow',
      chapter: 'Chapter One',
      cfi: '!OEBPS!Text/chapter01.xhtml#span#kobo\\.4\\.1:12',
      note: undefined,
      createdAt: new Date('2026-10-01T10:00:00Z'),
    })
    expect(secret).toMatchObject({
      text: 'There’s always another secret.',
      color: 'pink',
      note: 'Kelsier',
    })
    expect(deepness).toMatchObject({
      color: 'blue',
      chapter: 'Chapter Two',
      createdAt: new Date('2026-10-02T08:00:00Z'),
    })
    expect(books[0].highlights[0]).toMatchObject({ color: 'green', chapter: 'Part One' })
  })

  it('leaves highlights uncolored on firmware without the Color column', () => {
    const old = new Database(koboDatabase())
    old.exec('ALTER TABLE Bookmark DROP COLUMN Color')
    const [parsed] = kobo.parse([openDatabase('KoboReader.sqlite', old.serialize())])
    const colors =
      'books' in parsed ? parsed.books.flatMap((b) => b.highlights.map((h) => h.color)) : []
    expect(colors).toEqual([undefined, undefined, undefined, undefined])
  })
})
