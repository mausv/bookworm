import { z } from 'zod'
import type { Importer } from './types'

const documentSchema = z.object({
  title: z.string().default(''),
  author: z.string().default(''),
  entries: z.array(
    z.object({
      text: z.string().default(''),
      note: z.string().optional(),
      chapter: z.string().optional(),
      page: z.union([z.number(), z.string()]).optional(),
      time: z.number().optional(),
      color: z.string().optional(),
      drawer: z.string().optional(),
      pn_xp: z.union([z.string(), z.number()]).optional(),
    })
  ),
})

const exportSchema = z.union([
  z.object({ documents: z.array(documentSchema) }),
  documentSchema.transform((document) => ({ documents: [document] })),
])

function parseExport(content: string) {
  try {
    return exportSchema.safeParse(JSON.parse(content))
  } catch {
    return undefined
  }
}

export const koreader: Importer = {
  source: 'koreader',

  detect(content) {
    return content.trimStart().startsWith('{') && /"version"\s*:\s*"json\//.test(content)
  },

  parse(content) {
    const parsed = parseExport(content)
    if (!parsed?.success) return []
    return parsed.data.documents.map((document) => ({
      title: document.title.trim() || 'Untitled',
      // KOReader keeps one author per line.
      author: document.author.trim().replace(/\s*\n\s*/g, ', ') || undefined,
      highlights: document.entries
        .filter((e) => e.text.trim())
        .map((e) => ({
          text: e.text.trim(),
          // Before KOReader had highlight colors, the drawer (lighten, underscore…) was the only style.
          color: (e.color ?? e.drawer)?.toLowerCase(),
          chapter: e.chapter?.trim() || undefined,
          page: e.page === undefined ? undefined : String(e.page),
          // pn_xp is an xpointer in reflowable books and a page number in PDFs.
          cfi: typeof e.pn_xp === 'string' ? e.pn_xp : undefined,
          note: e.note?.trim() || undefined,
          createdAt: e.time ? new Date(e.time * 1000) : undefined,
        })),
    }))
  },
}
