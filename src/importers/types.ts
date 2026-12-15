import type Database from 'better-sqlite3'
import type { Source } from '@/shared/types'

export interface ParsedHighlight {
  text: string
  color?: string
  chapter?: string
  locStart?: number
  locEnd?: number
  page?: string
  cfi?: string
  note?: string
  createdAt?: Date
}

export interface ParsedBook {
  title: string
  author?: string
  highlights: ParsedHighlight[]
}

export interface Importer {
  source: Source
  detect(content: string): boolean
  parse(content: string): ParsedBook[]
}

export interface UploadedDatabase {
  file: string
  tables: Set<string>
  db: Database.Database
}

export type DatabaseImport = { files: string[] } & ({ books: ParsedBook[] } | { error: string })

// parse gets every database of one request that detect accepted and returns one import per
// database, or per set of databases that belong together.
export interface DatabaseImporter {
  source: Source
  detect(database: UploadedDatabase): boolean
  parse(databases: UploadedDatabase[]): DatabaseImport[]
}
