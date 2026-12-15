import type { Grade } from '@/lib/schedule'

export interface QueuedReview {
  vocabId: string
  mode: 'card' | 'match'
  grade: Grade
  at: number
}

const KEY = 'bookworm.outbox'
const BATCH = 200

type Store = Pick<Storage, 'getItem' | 'setItem'>
type Post = (reviews: QueuedReview[]) => Promise<unknown>

// Reviews wait here until the server has them, so grading works without a connection. `rejected`
// tells an answer from the server that it won't take a batch (which is then dropped) from a
// request that never got through (which is tried again later). `exclusive` keeps two tabs from
// sending the same reviews.
export function createOutbox(
  store: Store,
  post: Post,
  rejected: (error: unknown) => boolean,
  exclusive: (run: () => Promise<void>) => Promise<void> = (run) => run()
) {
  const listeners = new Set<() => void>()
  let items = read()
  let chain = Promise.resolve()

  function read(): QueuedReview[] {
    return JSON.parse(store.getItem(KEY) ?? '[]')
  }

  function write(next: QueuedReview[]) {
    items = next
    store.setItem(KEY, JSON.stringify(next))
    for (const listener of listeners) listener()
  }

  async function send() {
    for (;;) {
      const batch = read().slice(0, BATCH)
      if (!batch.length) return
      try {
        await post(batch)
      } catch (error) {
        if (!rejected(error)) return
        write(read().slice(batch.length))
        throw error
      }
      write(read().slice(batch.length))
    }
  }

  function flush() {
    const run = chain.then(() => exclusive(send))
    chain = run.catch(() => undefined)
    return run
  }

  return {
    add(reviews: QueuedReview[]) {
      write([...read(), ...reviews])
      return flush()
    },
    flush,
    pending: () => items,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
