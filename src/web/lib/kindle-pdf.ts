import { cleanTitle } from '@/importers/text'

export interface PdfGlyph {
  ch: string
  id: string
  size: number
  x: number
  y: number
  width: number
}

export interface PdfMark {
  rgb: number[]
  quads: number[][]
}

export interface PdfPage {
  glyphs: PdfGlyph[]
  marks: PdfMark[]
}

export interface PdfHighlight {
  text: string
  color: string
  page: number
  chapter?: string
  note?: string
}

interface Line {
  x: number
  y: number
  size: number
  text: string
}

interface Draft {
  page: number
  endPage: number
  x: number
  y: number
  rgb: number[]
  lines: string[]
  startsPage: boolean
  endsPage: boolean
}

const PALETTE: [string, number[]][] = [
  ['yellow', [255, 247, 175]],
  ['aqua', [75, 217, 219]],
  ['orange', [255, 215, 174]],
  ['pink', [255, 191, 206]],
  ['green', [63, 224, 171]],
]

// Kindle maps f-ligature glyphs to U+0000. Each distinct glyph gets a private-use placeholder, and
// the ligature it stands for is the one that turns the most words around it into known ones.
const HOLE = /[-]/g
const WORD = /[\p{L}-]+/gu
const LIGATURES = ['ff', 'fi', 'fl', 'ffi', 'ffl']
const ANCHORS = new Set(
  [
    'first find finally fire five fine final field figure finger fingers finish finished fill',
    'filled firm fit fish film fix fixed define defined confidence confident significant specific',
    'terrified satisfied identified justified benefit profit scientific magnificent artificial',
    'sacrifice infinite fin firme fiesta figura fila fijo oficina edificio beneficio confianza',
    'suficiente significa definir infinito',
    'fly flew floor flat flow flowed flame flames flash flesh fled flee float flood flower flowers',
    'reflect reflected reflection influence conflict fluid flung flicker flag flip flor flores',
    'flecha flotar reflejo conflicto influencia flujo flaco',
    'off effect effects effort efforts different difference offer offered stuff staff cliff stiff',
    'suffer suffered coffee affair afford affect affected stuffed sheriff',
    'office officer officers official difficult difficulty sufficient efficient traffic coffin',
    'affirm suffice',
    'baffled baffling shuffle shuffled shuffling muffled ruffled scuffle affluent raffle waffle',
  ].flatMap((words) => words.split(' '))
)

const PAGE_NUMBER = /^\s*\d+\s*$/
const NOTE_ENTRY = /^\D*(\d+)\s*\|.*\)$/

function toRows(glyphs: PdfGlyph[], charOf: (glyph: PdfGlyph) => string) {
  const seen = new Set<string>()
  const rows: PdfGlyph[][] = []
  for (const glyph of [...glyphs].sort((a, b) => b.y - a.y)) {
    const key = `${glyph.id}|${glyph.ch}|${glyph.x.toFixed(1)}|${glyph.y.toFixed(1)}`
    if (seen.has(key)) continue
    seen.add(key)
    const row = rows.at(-1)
    if (row && row[0].y - glyph.y <= 1) row.push(glyph)
    else rows.push([glyph])
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x)
    return {
      glyphs: row,
      x: row[0].x - row[0].width / 2,
      y: row[0].y,
      size: row[0].size,
      text: row.map(charOf).join(''),
    }
  })
}

function withoutPageNumber<T extends Line>(lines: T[]) {
  return PAGE_NUMBER.test(lines.at(-1)?.text ?? '') ? lines.slice(0, -1) : lines
}

function boxOf(quad: number[]) {
  const xs = [quad[0], quad[2], quad[4], quad[6]]
  const ys = [quad[1], quad[3], quad[5], quad[7]]
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}

function holeFiller(evidence: Map<string, Map<string, number>>) {
  const ligatures = new Map<string, string>()
  for (const [hole, patterns] of evidence) {
    const scores = LIGATURES.map((ligature) => {
      let score = 0
      for (const [pattern, count] of patterns) {
        if (ANCHORS.has(pattern.replace('_', ligature))) score += count
      }
      return { ligature, score }
    }).sort((a, b) => b.score - a.score)
    if (scores[0].score > scores[1].score) ligatures.set(hole, scores[0].ligature)
  }
  return (text: string) => text.replace(HOLE, (hole) => ligatures.get(hole) ?? '�')
}

function joinLines(lines: string[]) {
  return lines
    .reduce((text, line) =>
      /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line) ? text.slice(0, -1) + line : `${text} ${line}`
    )
    .replace(/\s+/g, ' ')
    .trim()
}

function colorName(rgb: number[]) {
  const distance = (other: number[]) => other.reduce((sum, v, i) => sum + (v - rgb[i]) ** 2, 0)
  return PALETTE.reduce((best, entry) => (distance(entry[1]) < distance(best[1]) ? entry : best))[0]
}

function chapterTitle(heading: string, chapterWord: string) {
  if (/^\d+$/.test(heading)) return `${chapterWord} ${heading}`
  if (heading !== heading.toUpperCase() || heading === heading.toLowerCase()) return heading
  return heading.toLowerCase().replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase())
}

function findHeadings(pages: Line[][], bodySize: number) {
  const headings: { page: number; y: number; text: string }[] = []
  pages.forEach((lines, index) => {
    let previous = false
    for (const line of lines) {
      const text = line.text.replace(/\s+/g, ' ').trim()
      const isHeading = line.size >= bodySize * 1.5 && (text.length > 1 || /\d/.test(text))
      if (isHeading && previous) headings[headings.length - 1].text += ` ${text}`
      else if (isHeading) headings.push({ page: index + 1, y: line.y, text })
      previous = isHeading
    }
  })
  return headings
}

// The "Annotations" pages Kindle appends list each noted highlight as a heading with its page,
// the text, a date in smaller type, the note aligned with the heading, and another date.
function parseNotes(lines: Line[]) {
  const entries: { page: number; text: string[]; note: string[] }[] = []
  let heading: Line | undefined
  let stage: 'text' | 'note' | 'done' = 'done'
  for (const line of lines) {
    const text = line.text.trim()
    const match = text.match(NOTE_ENTRY)
    if (match) {
      heading = line
      stage = 'text'
      entries.push({ page: Number(match[1]), text: [], note: [] })
    } else if (!heading || stage === 'done') {
      continue
    } else if (line.size < heading.size - 1) {
      stage = stage === 'text' ? 'note' : 'done'
    } else if (stage === 'text') {
      entries[entries.length - 1].text.push(text)
    } else if (Math.abs(line.x - heading.x) < 4) {
      entries[entries.length - 1].note.push(text)
    } else {
      stage = 'done'
    }
  }
  return entries
    .filter((entry) => entry.note.length)
    .map((entry) => ({
      page: entry.page,
      text: entry.text.join(' '),
      note: entry.note.join(' ').replace(/^[^:]*:\s*/, ''),
    }))
}

function lettersOf(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

function sharedPrefix(a: string, b: string) {
  let length = 0
  while (length < a.length && a[length] === b[length]) length++
  return length
}

function closestByText<T extends { text: string }>(candidates: T[], text: string) {
  const wanted = lettersOf(text)
  let best: { candidate: T; score: number } | undefined
  for (const candidate of candidates) {
    const letters = lettersOf(candidate.text)
    const shared = sharedPrefix(letters, wanted)
    if (shared < Math.min(letters.length, wanted.length) / 2) continue
    const score = shared / Math.max(letters.length, wanted.length)
    if (!best || score > best.score) best = { candidate, score }
  }
  return best?.candidate
}

export async function extractHighlights(
  pages: Iterable<PdfPage> | AsyncIterable<PdfPage>,
  chapterWord = 'Chapter'
): Promise<PdfHighlight[]> {
  const holes = new Map<string, string>()
  const charOf = (glyph: PdfGlyph) => {
    if (glyph.ch !== '\u0000') return glyph.ch
    const hole = holes.get(glyph.id) ?? String.fromCharCode(0xe000 + holes.size)
    holes.set(glyph.id, hole)
    return hole
  }

  const evidence = new Map<string, Map<string, number>>()
  const sizes = new Map<number, number>()
  const pageLines: Line[][] = []
  const drafts: Draft[] = []
  let lastMarkedPage = 0

  for await (const { glyphs, marks } of pages) {
    const page = pageLines.length + 1
    const rows = toRows(glyphs, charOf)
    pageLines.push(rows.map(({ x, y, size, text }) => ({ x, y, size, text })))
    for (const row of rows) {
      const size = Math.round(row.size)
      sizes.set(size, (sizes.get(size) ?? 0) + row.glyphs.length)
      for (const [word] of row.text.matchAll(WORD)) {
        const found = word.match(HOLE)
        if (found?.length !== 1) continue
        const pattern = word.toLowerCase().replace(found[0], '_')
        const patterns = evidence.get(found[0]) ?? new Map<string, number>()
        patterns.set(pattern, (patterns.get(pattern) ?? 0) + 1)
        evidence.set(found[0], patterns)
      }
    }
    if (!marks.length) continue

    lastMarkedPage = page
    const body = withoutPageNumber(rows)
    const visible = (glyph: PdfGlyph) => glyph.ch.trim() !== ''
    const first = body[0]?.glyphs.find(visible)
    const last = body.at(-1)?.glyphs.findLast(visible)
    const all = rows.flatMap((row) => row.glyphs)
    for (const mark of marks) {
      const boxes = mark.quads.map(boxOf).sort((a, b) => b.y1 - a.y1 || a.x0 - b.x0)
      const parts = boxes.map((box) =>
        all.filter((g) => g.x >= box.x0 && g.x <= box.x1 && g.y >= box.y0 && g.y <= box.y1)
      )
      const lines = parts.map((part) => part.map(charOf).join('').trim()).filter(Boolean)
      if (!lines.length) continue
      drafts.push({
        page,
        endPage: page,
        x: boxes[0].x0,
        y: boxes[0].y1,
        rgb: mark.rgb,
        lines,
        startsPage: !!first && parts[0].includes(first),
        endsPage: !!last && parts[parts.length - 1].includes(last),
      })
    }
  }

  const merged: Draft[] = []
  for (const draft of drafts.sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)) {
    const head = draft.startsPage
      ? merged.find(
          (m) => m.endsPage && m.endPage === draft.page - 1 && m.rgb.join() === draft.rgb.join()
        )
      : undefined
    if (!head) {
      merged.push(draft)
      continue
    }
    head.lines.push(...draft.lines)
    head.endPage = draft.page
    head.endsPage = draft.endsPage
  }

  const fill = holeFiller(evidence)
  const bodySize = [...sizes.keys()].reduce(
    (a, b) => ((sizes.get(b) ?? 0) > (sizes.get(a) ?? 0) ? b : a),
    0
  )
  const headings = findHeadings(pageLines.slice(0, lastMarkedPage), bodySize)
  const highlights = merged.map((draft): PdfHighlight => {
    const heading = headings.findLast(
      (h) => h.page < draft.page || (h.page === draft.page && h.y > draft.y)
    )
    return {
      text: joinLines(draft.lines.map(fill)),
      color: colorName(draft.rgb),
      page: draft.page,
      chapter: heading && chapterTitle(fill(heading.text), chapterWord),
    }
  })

  for (const { page, text, note } of parseNotes(
    pageLines.slice(lastMarkedPage).flatMap(withoutPageNumber)
  )) {
    const target = closestByText(
      highlights.filter((h) => h.page === page),
      text
    )
    if (target) target.note = target.note ? `${target.note}\n${note}` : note
  }
  return highlights
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Writes the same markup as the Kindle app's notebook export so it goes through that importer.
export function notebookHtml(book: { title: string; author?: string }, highlights: PdfHighlight[]) {
  const entries = highlights.flatMap((h) => {
    const where = `${h.chapter ? `${escapeHtml(h.chapter)} &gt; ` : ''}Page ${h.page}`
    const entry = (heading: string, text: string) =>
      `<div class="noteHeading">${heading} - ${where}</div>\n<div class="noteText">${escapeHtml(text)}</div>`
    return [
      entry(`Highlight (<span class="annotation_${h.color}">${h.color}</span>)`, h.text),
      ...(h.note ? [entry('Note', h.note)] : []),
    ]
  })
  return [
    '<html><body><div class="bodyContainer">',
    `<div class="bookTitle">${escapeHtml(book.title)}</div>`,
    `<div class="authors">${escapeHtml(book.author ?? '')}</div>`,
    ...entries,
    '</div></body></html>',
  ].join('\n')
}

export function guessBook(fileName: string) {
  const name = cleanTitle(fileName.replace(/\.pdf$/i, ''))
  const match = name.match(/^(.*\S)\s*\(([^()]+)\)$/)
  return match ? { title: match[1], author: match[2].trim() } : { title: name, author: '' }
}
