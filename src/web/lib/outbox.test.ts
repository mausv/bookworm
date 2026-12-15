import { describe, expect, it, vi } from 'vitest'
import { createOutbox, type QueuedReview } from './outbox'

function memoryStore(initial?: QueuedReview[]) {
  const values = new Map<string, string>()
  if (initial) values.set('bookworm.outbox', JSON.stringify(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

const review = (n: number): QueuedReview => ({
  vocabId: `v${n}`,
  mode: 'card',
  grade: 'good',
  at: n,
})
const offline = new TypeError('Failed to fetch')
const refused = new Error('Invalid input')
const rejected = (error: unknown) => error === refused

describe('createOutbox', () => {
  it('sends a review and forgets it', async () => {
    const post = vi.fn().mockResolvedValue({ recorded: 1 })
    const outbox = createOutbox(memoryStore(), post, rejected)
    await outbox.add([review(1)])
    expect(post).toHaveBeenCalledWith([review(1)])
    expect(outbox.pending()).toEqual([])
  })

  it('keeps reviews while offline and sends them in order once the connection is back', async () => {
    const store = memoryStore()
    const post = vi.fn().mockRejectedValue(offline)
    const outbox = createOutbox(store, post, rejected)
    await outbox.add([review(1)])
    await outbox.add([review(2)])
    expect(outbox.pending()).toEqual([review(1), review(2)])

    post.mockReset().mockResolvedValue({ recorded: 2 })
    await createOutbox(store, post, rejected).flush()
    expect(post).toHaveBeenCalledExactlyOnceWith([review(1), review(2)])
    expect(store.getItem('bookworm.outbox')).toBe('[]')
  })

  it('never sends a review twice when grades come in quick succession', async () => {
    const sent: QueuedReview[] = []
    const post = vi.fn(async (batch: QueuedReview[]) => {
      await Promise.resolve()
      sent.push(...batch)
    })
    const outbox = createOutbox(memoryStore(), post, rejected)
    await Promise.all([outbox.add([review(1)]), outbox.add([review(2)]), outbox.add([review(3)])])
    expect(sent).toEqual([review(1), review(2), review(3)])
  })

  it('drops a batch the server refuses and reports it', async () => {
    const post = vi.fn().mockRejectedValue(refused)
    const outbox = createOutbox(memoryStore(), post, rejected)
    await expect(outbox.add([review(1)])).rejects.toBe(refused)
    expect(outbox.pending()).toEqual([])
  })

  it('sends a long backlog in batches of 200', async () => {
    const backlog = Array.from({ length: 450 }, (_, n) => review(n))
    const post = vi.fn().mockResolvedValue({})
    await createOutbox(memoryStore(backlog), post, rejected).flush()
    expect(post.mock.calls.map(([batch]) => batch.length)).toEqual([200, 200, 50])
  })

  it('tells subscribers when the queue changes', async () => {
    const outbox = createOutbox(memoryStore(), vi.fn().mockRejectedValue(offline), rejected)
    const listener = vi.fn()
    const unsubscribe = outbox.subscribe(listener)
    await outbox.add([review(1)])
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    await outbox.add([review(2)])
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
