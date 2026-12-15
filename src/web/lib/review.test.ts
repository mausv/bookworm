import { describe, expect, it } from 'vitest'
import { nextDue, splitTerm } from './review'

const DAY = 24 * 60 * 60 * 1000
const now = Date.parse('2026-12-14T15:00:00Z')

describe('nextDue', () => {
  it('previews when a card comes back for each grade', () => {
    const card = { dueAt: new Date(now - DAY).toISOString(), intervalDays: 3, ease: 2.5 }
    expect(nextDue(card, 'again', now)).toBe(now + 10 * 60 * 1000)
    expect(nextDue(card, 'good', now)).toBe(now + 8 * DAY)
    expect(nextDue(card, 'easy', now)).toBe(now + 21 * DAY)
  })

  it('starts a new card tomorrow', () => {
    expect(nextDue({ dueAt: null, intervalDays: 0, ease: 2.5 }, 'good', now)).toBe(now + DAY)
  })
})

describe('splitTerm', () => {
  it('splits around the first case-insensitive match', () => {
    expect(splitTerm('The Petrichor rose.', 'petrichor')).toEqual(['The ', 'Petrichor', ' rose.'])
  })

  it('returns the whole text when the term is absent', () => {
    expect(splitTerm('Nothing here', 'word')).toEqual(['Nothing here'])
    expect(splitTerm('Nothing here', '')).toEqual(['Nothing here'])
  })
})
