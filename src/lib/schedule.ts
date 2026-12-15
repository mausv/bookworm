import type { VocabStatus } from '@/shared/types'

export const DAY_MS = 24 * 60 * 60 * 1000
export const KNOWN_AFTER_DAYS = 21
export const NEW_PER_DAY = 20

const RELEARN_MS = 10 * 60 * 1000
const MIN_EASE = 1.3

export const GRADES = ['again', 'good', 'easy'] as const
export type Grade = (typeof GRADES)[number]

export interface Schedule {
  dueAt: Date | null
  intervalDays: number
  ease: number
}

export function statusOf(intervalDays: number): VocabStatus {
  return intervalDays >= KNOWN_AFTER_DAYS ? 'known' : 'learning'
}

// SM-2 with three grades. A miss comes back within the session and starts the word over with a
// lower ease. A right answer before the word is due changes nothing, so practising a chapter twice
// in a day doesn't push its words weeks ahead. "easy" is the user saying they know the word.
export function reschedule(current: Schedule, grade: Grade, now: number): Schedule {
  if (grade === 'again') {
    return {
      dueAt: new Date(now + RELEARN_MS),
      intervalDays: 0,
      ease: Math.max(MIN_EASE, current.ease - 0.2),
    }
  }
  if (grade === 'easy') {
    const intervalDays = Math.max(
      KNOWN_AFTER_DAYS,
      Math.round(current.intervalDays * current.ease * 1.3)
    )
    return {
      dueAt: new Date(now + intervalDays * DAY_MS),
      intervalDays,
      ease: current.ease + 0.15,
    }
  }
  if (current.dueAt && current.dueAt.getTime() > now) return current
  const intervalDays =
    current.intervalDays === 0
      ? 1
      : current.intervalDays === 1
        ? 3
        : Math.round(current.intervalDays * current.ease)
  return { dueAt: new Date(now + intervalDays * DAY_MS), intervalDays, ease: current.ease }
}

export function startOfLocalDay(now: number, tzOffset: number) {
  const shift = tzOffset * 60_000
  return Math.floor((now - shift) / DAY_MS) * DAY_MS + shift
}
