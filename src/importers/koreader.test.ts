import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { koreader } from './koreader'

const content = fs.readFileSync(
  new URL('fixtures/koreader-highlights.json', import.meta.url),
  'utf8'
)

describe('KOReader exporter json', () => {
  const [book] = koreader.parse(content)

  it('detects KOReader exports only', () => {
    expect(koreader.detect(content)).toBe(true)
    expect(koreader.detect('{"$format":"readest-annotations"}')).toBe(false)
    expect(koreader.detect('==========')).toBe(false)
  })

  it('reads the book', () => {
    expect(book).toMatchObject({ title: 'The Hero of Ages', author: 'Brandon Sanderson' })
  })

  it('keeps chapter, page, xpointer, note and time, and skips entries without text', () => {
    expect(book.highlights).toHaveLength(5)
    expect(book.highlights[1]).toEqual({
      text: "I'm not sure there is a difference between faith and hope.",
      color: 'orange',
      chapter: 'Chapter 1',
      page: '14',
      cfi: '/body/DocFragment[6]/body/div/p[22]/text().0',
      note: 'Sazed, always',
      createdAt: new Date(1792224100000),
    })
    expect(book.highlights[4]).toMatchObject({ page: 'xii', cfi: undefined })
  })

  it('uses the color, or the drawer style when an older KOReader exported none', () => {
    expect(book.highlights.map((h) => h.color)).toEqual([
      'yellow',
      'orange',
      'cyan',
      'lighten',
      'gray',
    ])
  })

  it('reads the multi-book form and joins multiple authors', () => {
    const single = JSON.parse(content)
    const multi = JSON.stringify({
      created_on: 1792310400,
      version: 'json/1.0.0',
      documents: [
        { ...single, created_on: undefined, version: undefined },
        { title: 'Good Omens', author: 'Terry Pratchett\nNeil Gaiman', entries: [] },
      ],
    })
    expect(koreader.detect(multi)).toBe(true)
    expect(koreader.parse(multi).map((b) => [b.title, b.author, b.highlights.length])).toEqual([
      ['The Hero of Ages', 'Brandon Sanderson', 5],
      ['Good Omens', 'Terry Pratchett, Neil Gaiman', 0],
    ])
  })

  it('returns nothing for malformed files', () => {
    expect(koreader.parse('{"version":"json/1.0.0"')).toEqual([])
    expect(koreader.parse('{"version":"json/1.0.0","entries":"no"}')).toEqual([])
  })
})
