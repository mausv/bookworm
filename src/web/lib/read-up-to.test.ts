import { describe, expect, it } from 'vitest'
import { cutoffQuery, seriesCutoff } from './read-up-to'

const books = [
  { id: 'b1', chapters: [{ id: 'c1' }, { id: 'c2' }] },
  { id: 'b2', chapters: [] },
]

describe('seriesCutoff', () => {
  it('reads a whole book or a chapter of it', () => {
    expect(seriesCutoff('b2', books)).toEqual({ bookId: 'b2' })
    expect(seriesCutoff('b1:c2', books)).toEqual({ bookId: 'b1', chapterId: 'c2' })
  })

  it('drops a cutoff that no longer exists', () => {
    expect(seriesCutoff('', books)).toBeUndefined()
    expect(seriesCutoff('gone', books)).toBeUndefined()
    expect(seriesCutoff('b1:gone', books)).toBeUndefined()
    expect(seriesCutoff('b2:c1', books)).toBeUndefined()
  })
})

describe('cutoffQuery', () => {
  it('builds the lore query string', () => {
    expect(cutoffQuery(undefined)).toBe('')
    expect(cutoffQuery({ bookId: 'b2' })).toBe('?upToBook=b2')
    expect(cutoffQuery({ bookId: 'b1', chapterId: 'c2' })).toBe('?upToBook=b1&upToChapter=c2')
  })
})
