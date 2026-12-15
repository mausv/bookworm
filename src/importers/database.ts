import Database from 'better-sqlite3'
import type { UploadedDatabase } from './types'

const SQLITE_HEADER = Buffer.from('SQLite format 3\0')

export function isSqlite(bytes: Uint8Array) {
  return SQLITE_HEADER.equals(bytes.subarray(0, SQLITE_HEADER.length))
}

export function openDatabase(file: string, bytes: Uint8Array): UploadedDatabase {
  const copy = Buffer.from(bytes)
  // SQLite can't open a WAL-mode database from memory. Marking it as rollback-journal (header
  // bytes 18-19) makes it readable; the pages are the same, only uncheckpointed changes are lost.
  copy.fill(1, 18, 20)
  const db = new Database(copy, { readonly: true })
  // The file is someone's upload: keep its schema from running functions or virtual tables it
  // shouldn't, and check page cells instead of trusting them.
  db.pragma('trusted_schema = OFF')
  db.pragma('cell_size_check = ON')
  const tables = db
    .prepare<[], string>("SELECT name FROM sqlite_schema WHERE type = 'table'")
    .pluck()
    .all()
  return { file, db, tables: new Set(tables) }
}
