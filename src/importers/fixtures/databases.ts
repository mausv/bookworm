import Database from 'better-sqlite3'

function insert(db: Database.Database, table: string, rows: Record<string, unknown>[]) {
  for (const row of rows) {
    const columns = Object.keys(row)
    db.prepare(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((c) => `@${c}`).join(', ')})`
    ).run(row)
  }
}

const KEPUB = 'file:///mnt/onboard/Sanderson/The Well of Ascension.kepub.epub'
const CHAPTER_1 = `${KEPUB}!OEBPS!Text/chapter01.xhtml`
const CHAPTER_2 = `${KEPUB}!OEBPS!Text/chapter02.xhtml`
const STORE = '5d7c3f0e-8a61-4b8e-9d2a-1f3b6c2e4a90'
const STORE_PART = `${STORE}!!OEBPS/part1.html`

export function koboDatabase() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE Bookmark (
      BookmarkID TEXT NOT NULL, VolumeID TEXT NOT NULL, ContentID TEXT NOT NULL,
      StartContainerPath TEXT NOT NULL, StartContainerChildIndex INTEGER NOT NULL,
      StartOffset INTEGER NOT NULL, EndContainerPath TEXT NOT NULL,
      EndContainerChildIndex INTEGER NOT NULL, EndOffset INTEGER NOT NULL, Text TEXT,
      Annotation TEXT, ExtraAnnotationData BLOB, DateCreated TEXT,
      ChapterProgress REAL NOT NULL DEFAULT 0, Hidden BOOL NOT NULL DEFAULT 0, Version TEXT,
      DateModified TEXT, Creator TEXT, UUID TEXT, UserID TEXT, SyncTime TEXT,
      Published BIT DEFAULT false, ContextString TEXT, Type TEXT, Color INTEGER,
      PRIMARY KEY (BookmarkID)
    );
    CREATE TABLE content (
      ContentID TEXT NOT NULL, ContentType TEXT NOT NULL, MimeType TEXT NOT NULL, BookID TEXT,
      BookTitle TEXT, Title TEXT COLLATE NOCASE, Attribution TEXT COLLATE NOCASE,
      VolumeIndex INTEGER, ___UserID TEXT NOT NULL DEFAULT '', PRIMARY KEY (ContentID)
    );
  `)

  const kepub = { MimeType: 'application/x-kobo-epub+zip', BookTitle: 'The Well of Ascension' }
  const store = { MimeType: 'application/epub+zip', BookTitle: 'Mistborn: Secret History' }
  insert(db, 'content', [
    {
      ...kepub,
      ContentID: KEPUB,
      ContentType: '6',
      BookID: null,
      Title: 'The Well of Ascension',
      Attribution: 'Brandon Sanderson',
      VolumeIndex: -1,
    },
    { ...kepub, ContentID: CHAPTER_1, ContentType: '9', BookID: KEPUB, Title: 'chapter01', VolumeIndex: 1 },
    { ...kepub, ContentID: `${CHAPTER_1}-1`, ContentType: '899', BookID: KEPUB, Title: 'Chapter One', VolumeIndex: 1 },
    { ...kepub, ContentID: `${CHAPTER_1}#p2-2`, ContentType: '899', BookID: KEPUB, Title: 'Part', VolumeIndex: 2 },
    { ...kepub, ContentID: CHAPTER_2, ContentType: '9', BookID: KEPUB, Title: 'chapter02', VolumeIndex: 3 },
    { ...kepub, ContentID: `${CHAPTER_2}#c2-1`, ContentType: '899', BookID: KEPUB, Title: 'Chapter Two', VolumeIndex: 3 },
    {
      ...store,
      ContentID: STORE,
      ContentType: '6',
      BookID: null,
      Title: 'Mistborn: Secret History',
      Attribution: 'Brandon Sanderson',
      VolumeIndex: -1,
    },
    { ...store, ContentID: STORE_PART, ContentType: '9', BookID: STORE, Title: 'Part One', VolumeIndex: 0 },
  ])

  const bookmark = (
    id: number,
    ContentID: string,
    StartContainerPath: string,
    StartOffset: number,
    fields: Record<string, unknown>
  ) => ({
    BookmarkID: `bm-${id}`,
    VolumeID: ContentID.startsWith(STORE) ? STORE : KEPUB,
    ContentID,
    StartContainerPath,
    StartContainerChildIndex: 0,
    StartOffset,
    EndContainerPath: StartContainerPath,
    EndContainerChildIndex: 0,
    EndOffset: StartOffset + 10,
    Annotation: null,
    Hidden: 'false',
    Type: 'highlight',
    ...fields,
  })
  insert(db, 'Bookmark', [
    bookmark(1, CHAPTER_1, 'span#kobo\\.4\\.1', 12, {
      Text: 'atium',
      DateCreated: '2026-10-01T10:00:00.000',
      ChapterProgress: 0.1,
      Color: 0,
    }),
    bookmark(2, CHAPTER_1, 'span#kobo\\.9\\.2', 0, {
      Text: 'There’s always another secret. ',
      Annotation: 'Kelsier',
      DateCreated: '2026-10-01T10:05:00Z',
      ChapterProgress: 0.5,
      Type: 'note',
      Color: 1,
    }),
    bookmark(3, CHAPTER_2, 'span#kobo\\.3\\.1', 4, {
      Text: 'the Deepness',
      DateCreated: '2026-10-02 08:00:00',
      ChapterProgress: 0.2,
      Color: 2,
    }),
    bookmark(4, CHAPTER_2, 'span#kobo\\.7\\.1', 0, {
      Text: null,
      DateCreated: '2026-10-02T08:10:00Z',
      ChapterProgress: 0.4,
      Type: 'dogear',
      Color: null,
    }),
    bookmark(5, CHAPTER_2, 'span#kobo\\.8\\.1', 0, {
      Text: 'Vin',
      DateCreated: '2026-10-02T08:20:00Z',
      ChapterProgress: 0.6,
      Hidden: 'true',
      Color: 0,
    }),
    bookmark(6, CHAPTER_2, 'span#kobo\\.9\\.1', 0, {
      Text: '  ',
      DateCreated: '2026-10-02T08:30:00Z',
      ChapterProgress: 0.7,
      Color: 0,
    }),
    bookmark(7, STORE_PART, 'span#kobo\\.2\\.1', 30, {
      Text: 'the Well',
      DateCreated: '2026-10-03T09:00:00Z',
      ChapterProgress: 0.3,
      Color: 3,
    }),
  ])
  return db.serialize()
}

// Core Data stores run in WAL mode, which the header records in bytes 18-19.
function asWal(buffer: Buffer) {
  buffer.fill(2, 18, 20)
  return buffer
}

const ASSET = 'A3F1C2D4E5B6A7F8C9D0E1F2A3B4C5D6'

export function appleBooksDatabases() {
  const annotations = new Database(':memory:')
  annotations.exec(`
    CREATE TABLE ZAEANNOTATION (
      Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZANNOTATIONDELETED INTEGER,
      ZANNOTATIONISUNDERLINE INTEGER, ZANNOTATIONSTYLE INTEGER, ZANNOTATIONTYPE INTEGER,
      ZPLLOCATIONRANGEEND INTEGER, ZPLLOCATIONRANGESTART INTEGER,
      ZANNOTATIONCREATIONDATE TIMESTAMP, ZANNOTATIONMODIFICATIONDATE TIMESTAMP,
      ZANNOTATIONASSETID VARCHAR, ZANNOTATIONCREATORIDENTIFIER VARCHAR,
      ZANNOTATIONLOCATION VARCHAR, ZANNOTATIONNOTE VARCHAR, ZANNOTATIONREPRESENTATIVETEXT VARCHAR,
      ZANNOTATIONSELECTEDTEXT VARCHAR, ZANNOTATIONUUID VARCHAR, ZFUTUREPROOFING5 VARCHAR
    );
  `)
  const annotation = (id: number, fields: Record<string, unknown>) => ({
    Z_ENT: 2,
    Z_OPT: 1,
    ZANNOTATIONDELETED: 0,
    ZANNOTATIONISUNDERLINE: 0,
    ZANNOTATIONTYPE: 2,
    ZANNOTATIONCREATIONDATE: 816000000 + id * 100,
    ZANNOTATIONMODIFICATIONDATE: 816000000 + id * 100,
    ZANNOTATIONASSETID: ASSET,
    ZANNOTATIONNOTE: null,
    ZANNOTATIONUUID: `0D2C6E1A-0000-4000-8000-00000000000${id}`,
    ...fields,
  })
  insert(annotations, 'ZAEANNOTATION', [
    annotation(1, {
      ZANNOTATIONSTYLE: 3,
      ZANNOTATIONCREATIONDATE: 816000100.25,
      ZANNOTATIONLOCATION: 'epubcfi(/6/8[prologue]!/4/2/6,/1:10,/1:18)',
      ZANNOTATIONSELECTEDTEXT: 'coinshot',
      ZFUTUREPROOFING5: 'Prologue',
    }),
    annotation(2, {
      ZANNOTATIONSTYLE: 4,
      ZANNOTATIONLOCATION: 'epubcfi(/6/10[ch01]!/4/2/14,/1:0,/1:49)',
      ZANNOTATIONNOTE: 'Wax, every time',
      ZANNOTATIONSELECTEDTEXT: 'Sometimes, the right thing is the wrong thing.',
      ZFUTUREPROOFING5: 'Chapter 1',
    }),
    annotation(3, {
      ZANNOTATIONSTYLE: 2,
      ZANNOTATIONLOCATION: 'epubcfi(/6/10[ch01]!/4/2/20,/1:4,/1:17)',
      ZANNOTATIONSELECTEDTEXT: 'Elendel Basin',
      ZFUTUREPROOFING5: 'Chapter 1',
    }),
    annotation(4, {
      ZANNOTATIONSTYLE: 1,
      ZANNOTATIONLOCATION: 'epubcfi(/6/12[ch02]!/4/2/2,/1:0,/1:7)',
      ZANNOTATIONSELECTEDTEXT: 'Ladrian',
      ZFUTUREPROOFING5: 'Chapter 2',
    }),
    annotation(5, {
      ZANNOTATIONISUNDERLINE: 1,
      ZANNOTATIONSTYLE: 0,
      ZANNOTATIONLOCATION: 'epubcfi(/6/12[ch02]!/4/2/8,/1:0,/1:9)',
      ZANNOTATIONSELECTEDTEXT: 'Roughs',
      ZFUTUREPROOFING5: 'Chapter 2',
    }),
    annotation(6, {
      ZANNOTATIONDELETED: 1,
      ZANNOTATIONSTYLE: 3,
      ZANNOTATIONLOCATION: 'epubcfi(/6/12[ch02]!/4/2/9,/1:0,/1:9)',
      ZANNOTATIONSELECTEDTEXT: 'Bloody Tan',
      ZFUTUREPROOFING5: 'Chapter 2',
    }),
    annotation(7, {
      ZANNOTATIONSTYLE: 3,
      ZANNOTATIONTYPE: 3,
      ZANNOTATIONLOCATION: 'epubcfi(/6/14[ch03]!/4/2/1:0)',
      ZANNOTATIONSELECTEDTEXT: null,
    }),
    annotation(8, {
      ZANNOTATIONSTYLE: 3,
      ZANNOTATIONASSETID: 'F00DFACE',
      ZANNOTATIONLOCATION: 'epubcfi(/6/4!/4/2/1:0)',
      ZANNOTATIONSELECTEDTEXT: 'a book no longer in the library',
    }),
  ])

  const library = new Database(':memory:')
  library.exec(`
    CREATE TABLE ZBKLIBRARYASSET (
      Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZCONTENTTYPE INTEGER,
      ZPURCHASEDATE TIMESTAMP, ZASSETID VARCHAR, ZAUTHOR VARCHAR, ZGENRE VARCHAR,
      ZLANGUAGE VARCHAR, ZTITLE VARCHAR
    );
  `)
  insert(library, 'ZBKLIBRARYASSET', [
    {
      Z_ENT: 5,
      Z_OPT: 1,
      ZCONTENTTYPE: 1,
      ZPURCHASEDATE: 815000000,
      ZASSETID: ASSET,
      ZAUTHOR: 'Brandon Sanderson',
      ZGENRE: 'Fantasy',
      ZLANGUAGE: 'en',
      ZTITLE: 'The Alloy of Law',
    },
  ])

  return { annotations: asWal(annotations.serialize()), library: asWal(library.serialize()) }
}
