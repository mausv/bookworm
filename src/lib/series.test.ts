import { describe, expect, it } from 'vitest'
import { setupTestDb } from '@/test/db'

const { db, schema, insertBook, insertHighlight, insertUser } = await setupTestDb()
const userId = insertUser().id
const { getBook, listBooks, updateBook } = await import('./books')
const { listLore, seriesLore, upsertLore } = await import('./lore')
const { deleteSeries, getSeries, listSeries, renameSeries, setSeries } = await import('./series')

const empire = insertBook(userId, { title: 'The Final Empire' })
const well = insertBook(userId, { title: 'The Well of Ascension' })
const hero = insertBook(userId, { title: 'The Hero of Ages' })
const elantris = insertBook(userId, { title: 'Elantris' })

function addChapter(bookId: string, title: string, position: number) {
  return db.insert(schema.chapter).values({ bookId, title, position }).returning().get()
}

const [one, two, three] = [1, 2, 3].map((n) => addChapter(empire.id, `Chapter ${n}`, n))
const wellOne = addChapter(well.id, 'Chapter 1', 1)
const wellTwo = addChapter(well.id, 'Chapter 2', 2)

const street = insertHighlight(empire.id, { text: 'a street urchin', chapterId: one.id })
const mistborn = insertHighlight(empire.id, { text: 'she is Mistborn', chapterId: three.id })
const noChapter = insertHighlight(empire.id, { text: 'Vin, from the blurb' })
const lord = insertHighlight(empire.id, { text: 'the Lord Ruler', chapterId: two.id })
const queen = insertHighlight(well.id, { text: 'Vin guards the king', chapterId: wellOne.id })
const mist = insertHighlight(well.id, { text: 'the mists kill', chapterId: wellTwo.id })

upsertLore(userId, {
  bookId: empire.id,
  name: 'Vin',
  kind: 'character',
  body: 'A thief who turns out to be Mistborn.',
  highlightIds: [street.id, mistborn.id, noChapter.id],
})
upsertLore(userId, {
  bookId: empire.id,
  name: 'Lord Ruler',
  kind: 'character',
  body: 'Immortal emperor.',
  highlightIds: [lord.id],
})
upsertLore(userId, { bookId: empire.id, name: 'Luthadel', kind: 'place', body: 'The capital.' })
upsertLore(userId, {
  bookId: well.id,
  name: 'vin',
  kind: 'character',
  body: 'Now the king’s protector.',
  highlightIds: [queen.id],
})
upsertLore(userId, {
  bookId: well.id,
  name: 'Deepness',
  kind: 'concept',
  body: 'The mists themselves.',
  highlightIds: [mist.id],
})
upsertLore(userId, { bookId: hero.id, name: 'Vin', kind: 'character', body: 'The ending.' })

const grouped = setSeries(userId, 'Mistborn', [empire.id, well.id])
const seriesId = grouped.seriesId ?? ''
updateBook(userId, hero.id, { series: 'mistborn', seriesPosition: 3 })

describe('setSeries and updateBook', () => {
  it('groups books in the order given and reuses a series by name', () => {
    expect(grouped).toMatchObject({ updated: 2, seriesId: expect.any(String) })
    expect(listSeries(userId)).toEqual([
      {
        id: seriesId,
        name: 'Mistborn',
        books: [
          expect.objectContaining({ title: 'The Final Empire', seriesPosition: 1 }),
          expect.objectContaining({ title: 'The Well of Ascension', seriesPosition: 2 }),
          expect.objectContaining({ title: 'The Hero of Ages', seriesPosition: 3 }),
        ],
      },
    ])
  })

  it('reports the series on books', () => {
    expect(getBook(userId, well.id)).toMatchObject({ series: 'Mistborn', seriesPosition: 2 })
    const titles = listBooks(userId).map((b) => [b.title, b.series])
    expect(titles).toContainEqual(['Elantris', null])
    expect(titles).toContainEqual(['The Hero of Ages', 'Mistborn'])
  })

  it('lists a series with its books and their chapters', () => {
    const found = getSeries(userId, seriesId)
    expect(found?.books[0].chapters.map((c) => c.title)).toEqual([
      'Chapter 1',
      'Chapter 2',
      'Chapter 3',
    ])
    expect(getSeries(insertUser().id, seriesId)).toBeUndefined()
  })

  it('removes a series once its last book leaves', () => {
    updateBook(userId, elantris.id, { series: 'Standalone', seriesPosition: 1 })
    expect(listSeries(userId).map((s) => s.name)).toEqual(['Mistborn', 'Standalone'])
    updateBook(userId, elantris.id, { series: null })
    expect(listSeries(userId).map((s) => s.name)).toEqual(['Mistborn'])
    expect(getBook(userId, elantris.id)).toMatchObject({ series: null, seriesPosition: null })
  })

  it('ignores books of other users', () => {
    const stranger = insertUser().id
    expect(setSeries(stranger, 'Stolen', [empire.id])).toEqual({ updated: 0, seriesId: null })
    expect(listSeries(stranger)).toEqual([])
    expect(getBook(userId, empire.id)?.series).toBe('Mistborn')
  })
})

describe('listLore up to a chapter', () => {
  const upTo = (chapterId: string) => listLore(userId, empire.id, { upToChapterId: chapterId })

  it('hides entries first met later and highlights past the chapter', () => {
    const entries = upTo(one.id)
    expect(entries.map((e) => e.name)).toEqual(['Vin', 'Luthadel'])
    const vin = entries[0]
    expect(vin.highlights.map((h) => h.text)).toEqual(['Vin, from the blurb', 'a street urchin'])
  })

  it('flags notes that may reach past the chapter', () => {
    expect(upTo(one.id).map((e) => [e.name, e.spoiler])).toEqual([
      ['Vin', true],
      ['Luthadel', true],
    ])
    expect(upTo(two.id).map((e) => [e.name, e.spoiler])).toEqual([
      ['Lord Ruler', false],
      ['Vin', true],
      ['Luthadel', true],
    ])
    expect(upTo(three.id).find((e) => e.name === 'Vin')?.spoiler).toBe(false)
  })

  it('shows everything without a cutoff and nothing for an unknown chapter', () => {
    expect(listLore(userId, empire.id).every((e) => !e.spoiler)).toBe(true)
    expect(listLore(userId, empire.id)).toHaveLength(3)
    expect(upTo(wellOne.id)).toEqual([])
  })
})

describe('seriesLore', () => {
  it('merges entries by name across books, in reading order', () => {
    const lore = seriesLore(userId, seriesId)
    expect(lore?.map((e) => e.name)).toEqual(['Deepness', 'Lord Ruler', 'Luthadel', 'Vin'])
    const vin = lore?.find((e) => e.name === 'Vin')
    expect(vin?.parts.map((p) => [p.bookTitle, p.body])).toEqual([
      ['The Final Empire', 'A thief who turns out to be Mistborn.'],
      ['The Well of Ascension', 'Now the king’s protector.'],
      ['The Hero of Ages', 'The ending.'],
    ])
  })

  it('stops at the book being read, and at the chapter within it', () => {
    const lore = seriesLore(userId, seriesId, { upTo: { bookId: well.id, chapterId: wellOne.id } })
    expect(lore?.map((e) => e.name)).toEqual(['Lord Ruler', 'Luthadel', 'Vin'])
    const vin = lore?.find((e) => e.name === 'Vin')
    expect(vin?.parts.map((p) => [p.bookTitle, p.spoiler])).toEqual([
      ['The Final Empire', false],
      ['The Well of Ascension', false],
    ])
    const wholeBook = seriesLore(userId, seriesId, { upTo: { bookId: well.id } })
    expect(wholeBook?.map((e) => e.name)).toContain('Deepness')
  })

  it('filters by kind and is private to its owner', () => {
    expect(seriesLore(userId, seriesId, { kind: 'place' })?.map((e) => e.name)).toEqual([
      'Luthadel',
    ])
    expect(seriesLore(insertUser().id, seriesId)).toBeUndefined()
    expect(seriesLore(userId, seriesId, { upTo: { bookId: elantris.id } })).toEqual([])
  })
})

describe('renameSeries and deleteSeries', () => {
  it('renames, refusing a name already taken', () => {
    updateBook(userId, elantris.id, { series: 'Cosmere' })
    expect(renameSeries(userId, seriesId, 'cosmere')).toEqual({
      error: 'You already have a series called "cosmere"',
    })
    expect(renameSeries(userId, seriesId, 'Mistborn Era 1')).toMatchObject({
      series: { name: 'Mistborn Era 1' },
    })
    expect(renameSeries(insertUser().id, seriesId, 'Mine')).toEqual({ error: 'Series not found' })
  })

  it('deletes the series and leaves its books', () => {
    expect(deleteSeries(insertUser().id, seriesId)).toEqual({ error: 'Series not found' })
    expect(deleteSeries(userId, seriesId)).toEqual({})
    expect(getBook(userId, empire.id)).toMatchObject({ series: null, seriesPosition: null })
    expect(getBook(userId, elantris.id)).toMatchObject({ series: 'Cosmere' })
  })
})
