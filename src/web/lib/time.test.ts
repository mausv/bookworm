import { describe, expect, it } from 'vitest'
import { timeAgo, timeUntil } from './time'

const now = Date.parse('2026-10-24T15:00:00Z')

describe('timeAgo', () => {
  it('uses the largest whole unit', () => {
    expect(timeAgo(now - 3 * 24 * 60 * 60 * 1000, 'en', now)).toBe('3 days ago')
    expect(timeAgo(now - 26 * 60 * 60 * 1000, 'en', now)).toBe('yesterday')
    expect(timeAgo(now - 2 * 60 * 60 * 1000, 'es', now)).toBe('hace 2 horas')
  })

  it('says now for under a minute', () => {
    expect(timeAgo(now - 10_000, 'en', now)).toBe('now')
  })
})

describe('timeUntil', () => {
  it('rounds to the nearest whole unit', () => {
    expect(timeUntil(now + 10 * 60 * 1000, 'en', now)).toBe('in 10 min.')
    expect(timeUntil(now + 24 * 60 * 60 * 1000, 'en', now)).toBe('tomorrow')
    expect(timeUntil(now + 21 * 24 * 60 * 60 * 1000, 'es', now)).toBe('dentro de 21 d')
    expect(timeUntil(now - 5000, 'en', now)).toBe('now')
  })
})
