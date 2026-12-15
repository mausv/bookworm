import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from './api'
import { createOutbox, type QueuedReview } from './outbox'
import { invalidateReading } from './queries'

// A gateway error means the server is unreachable, like no connection at all.
const outbox = createOutbox(
  localStorage,
  (reviews) => api('/reviews', { method: 'POST', json: { reviews } }),
  (error) => error instanceof ApiError && error.status < 500,
  async (run) => {
    await navigator.locks.request('bookworm.outbox', run)
  }
)

export function postReviews(reviews: Omit<QueuedReview, 'at'>[]) {
  const at = Date.now()
  return outbox.add(reviews.map((r) => ({ ...r, at })))
}

export const pendingReviews = outbox.pending

export function usePendingReviews() {
  return useSyncExternalStore(outbox.subscribe, outbox.pending)
}

// Sends reviews made offline when the app opens, comes back to the front or regains a connection.
export function useReviewSync() {
  const queryClient = useQueryClient()
  useEffect(() => {
    async function sync() {
      if (document.hidden || !outbox.pending().length) return
      try {
        await outbox.flush()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
      }
      if (!outbox.pending().length) await invalidateReading(queryClient)
    }
    void sync()
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [queryClient])
}
