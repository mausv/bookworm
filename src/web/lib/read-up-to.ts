import { useState } from 'react'

export function useReadUpTo(scope: string) {
  const key = `bookworm.readUpTo.${scope}`
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? '')
  function set(next: string) {
    if (next) localStorage.setItem(key, next)
    else localStorage.removeItem(key)
    setValue(next)
  }
  return [value, set] as const
}

interface CutoffBook {
  id: string
  chapters: { id: string }[]
}

// A series cutoff is stored as "bookId" (the whole book) or "bookId:chapterId".
export function seriesCutoff(value: string, books: CutoffBook[]) {
  const [bookId, chapterId] = value.split(':')
  const book = books.find((b) => b.id === bookId)
  if (!book) return undefined
  if (!chapterId) return { bookId }
  return book.chapters.some((c) => c.id === chapterId) ? { bookId, chapterId } : undefined
}

export function cutoffQuery(cutoff: ReturnType<typeof seriesCutoff>) {
  if (!cutoff) return ''
  const params = new URLSearchParams({ upToBook: cutoff.bookId })
  if (cutoff.chapterId) params.set('upToChapter', cutoff.chapterId)
  return `?${params}`
}
