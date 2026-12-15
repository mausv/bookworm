import { describe, expect, it } from 'vitest'
import { DAY_MS, reschedule, type Schedule, startOfLocalDay, statusOf } from './schedule'

const NOW = Date.UTC(2026, 11, 14, 12)
const fresh: Schedule = { dueAt: null, intervalDays: 0, ease: 2.5 }

function days(schedule: Schedule) {
  return ((schedule.dueAt?.getTime() ?? NaN) - NOW) / DAY_MS
}

describe('reschedule', () => {
  it('spaces right answers out: 1, 3, 8, 20, 50 days', () => {
    const intervals: number[] = []
    let schedule = fresh
    for (let i = 0; i < 5; i++) {
      schedule = reschedule({ ...schedule, dueAt: new Date(NOW) }, 'good', NOW)
      intervals.push(schedule.intervalDays)
    }
    expect(intervals).toEqual([1, 3, 8, 20, 50])
    expect(days(schedule)).toBe(50)
  })

  it('brings a missed word back in minutes with a lower ease', () => {
    const lapsed = reschedule({ dueAt: new Date(NOW), intervalDays: 20, ease: 2.5 }, 'again', NOW)
    expect(lapsed).toMatchObject({ intervalDays: 0, ease: 2.3 })
    expect(days(lapsed)).toBeCloseTo(10 / (24 * 60))
    expect(reschedule({ ...fresh, ease: 1.3 }, 'again', NOW).ease).toBe(1.3)
  })

  it('leaves the schedule alone for a right answer before the word is due', () => {
    const early = { dueAt: new Date(NOW + DAY_MS), intervalDays: 3, ease: 2.5 }
    expect(reschedule(early, 'good', NOW)).toBe(early)
    expect(reschedule(early, 'again', NOW).intervalDays).toBe(0)
  })

  it('sends a word marked easy at least three weeks out', () => {
    expect(reschedule(fresh, 'easy', NOW)).toMatchObject({ intervalDays: 21, ease: 2.65 })
    const mature = { dueAt: new Date(NOW + DAY_MS), intervalDays: 20, ease: 2.5 }
    expect(reschedule(mature, 'easy', NOW).intervalDays).toBe(65)
  })
})

describe('statusOf', () => {
  it('calls a word known once its interval reaches three weeks', () => {
    expect(statusOf(20)).toBe('learning')
    expect(statusOf(21)).toBe('known')
  })
})

describe('startOfLocalDay', () => {
  it('finds local midnight for offsets west and east of UTC', () => {
    expect(startOfLocalDay(NOW, 0)).toBe(Date.UTC(2026, 11, 14))
    expect(startOfLocalDay(Date.UTC(2026, 11, 14, 3), 360)).toBe(Date.UTC(2026, 11, 13, 6))
    expect(startOfLocalDay(Date.UTC(2026, 11, 14, 23), -120)).toBe(Date.UTC(2026, 11, 14, 22))
  })
})
