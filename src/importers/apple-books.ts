import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { DatabaseImporter, ParsedBook, UploadedDatabase } from './types'

const ANNOTATIONS = 'ZAEANNOTATION'
const LIBRARY = 'ZBKLIBRARYASSET'

// ZANNOTATIONSTYLE values; 0 is an underline without color.
const STYLES = ['underline', 'green', 'blue', 'yellow', 'pink', 'purple']

// Core Data stores dates as seconds since 2001-01-01 UTC.
const CORE_DATA_EPOCH = Date.UTC(2001, 0, 1)

const assetSchema = z.object({
  assetId: z.string(),
  title: z.string().nullable(),
  author: z.string().nullable(),
})

const annotationSchema = z.object({
  assetId: z.string(),
  text: z.string(),
  note: z.string().nullable(),
  cfi: z.string().nullable(),
  style: z.number().nullable(),
  createdAt: z.number().nullable(),
  chapter: z.string().nullable(),
})

function readAssets(libraries: UploadedDatabase[]) {
  const rows = libraries.flatMap(({ db }) =>
    db
      .prepare(
        `SELECT ZASSETID AS assetId, ZTITLE AS title, ZAUTHOR AS author
        FROM ${LIBRARY} WHERE ZASSETID IS NOT NULL`
      )
      .all()
  )
  const parsed = z.array(assetSchema).safeParse(rows)
  return parsed.success ? new Map(parsed.data.map((a) => [a.assetId, a])) : undefined
}

function readBooks(db: Database.Database, assets: Map<string, z.infer<typeof assetSchema>>) {
  const rows = db
    .prepare(
      `SELECT ZANNOTATIONASSETID AS assetId, ZANNOTATIONSELECTEDTEXT AS text,
        ZANNOTATIONNOTE AS note, ZANNOTATIONLOCATION AS cfi, ZANNOTATIONSTYLE AS style,
        ZANNOTATIONCREATIONDATE AS createdAt, ZFUTUREPROOFING5 AS chapter
      FROM ${ANNOTATIONS}
      WHERE ZANNOTATIONDELETED = 0 AND trim(IFNULL(ZANNOTATIONSELECTEDTEXT, '')) <> ''
        AND ZANNOTATIONASSETID IS NOT NULL
      ORDER BY ZANNOTATIONASSETID, ZANNOTATIONCREATIONDATE`
    )
    .all()
  const parsed = z.array(annotationSchema).safeParse(rows)
  if (!parsed.success) return undefined

  const books = new Map<string, ParsedBook>()
  for (const row of parsed.data) {
    const asset = assets.get(row.assetId)
    if (!asset?.title?.trim()) continue
    const book = books.get(row.assetId) ?? {
      title: asset.title.trim(),
      author: asset.author?.trim() || undefined,
      highlights: [],
    }
    books.set(row.assetId, book)
    book.highlights.push({
      text: row.text.trim(),
      color: row.style === null ? undefined : STYLES[row.style],
      chapter: row.chapter?.trim() || undefined,
      cfi: row.cfi ?? undefined,
      note: row.note?.trim() || undefined,
      createdAt:
        row.createdAt === null ? undefined : new Date(CORE_DATA_EPOCH + row.createdAt * 1000),
    })
  }
  return [...books.values()]
}

export const appleBooks: DatabaseImporter = {
  source: 'apple-books',

  detect(database) {
    return database.tables.has(ANNOTATIONS) || database.tables.has(LIBRARY)
  },

  parse(databases) {
    const annotations = databases.filter((d) => d.tables.has(ANNOTATIONS))
    const libraries = databases.filter((d) => !d.tables.has(ANNOTATIONS))
    if (!libraries.length) {
      return annotations.map((d) => ({
        files: [d.file],
        error: 'Upload the Apple Books library (BKLibrary…sqlite) together with this file',
      }))
    }
    if (!annotations.length) {
      return libraries.map((d) => ({
        files: [d.file],
        error: 'Upload the Apple Books annotations (AEAnnotation…sqlite) together with this file',
      }))
    }
    const assets = readAssets(libraries)
    return annotations.map((d) => {
      const files = [d.file, ...libraries.map((l) => l.file)]
      const books = assets && readBooks(d.db, assets)
      if (!books) return { files, error: 'This Apple Books database has an unexpected layout' }
      return { files, books }
    })
  },
}
