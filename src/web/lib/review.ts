import { type Grade, reschedule } from '@/lib/schedule'
import { api } from './api'
import type { Vocab } from './types'

export interface ReviewInput {
  vocabId: string
  mode: 'card' | 'match'
  grade: Grade
}

export function postReviews(reviews: ReviewInput[]) {
  return api<{ recorded: number }>('/reviews', { method: 'POST', json: { reviews } })
}

export function nextDue(
  card: Pick<Vocab, 'dueAt' | 'intervalDays' | 'ease'>,
  grade: Grade,
  now: number
) {
  const next = reschedule(
    { ...card, dueAt: card.dueAt === null ? null : new Date(card.dueAt) },
    grade,
    now
  )
  return next.dueAt?.getTime() ?? now
}

export function splitTerm(text: string, term: string) {
  const index = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1
  if (index < 0) return [text]
  return [
    text.slice(0, index),
    text.slice(index, index + term.length),
    text.slice(index + term.length),
  ]
}
