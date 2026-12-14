import { describe, expect, it } from 'vitest'
import { kindleHtml } from '@/importers/kindle-html'
import { extractHighlights, guessBook, notebookHtml, type PdfGlyph } from './kindle-pdf'

const WIDTH = 7
const UNMAPPED = '①②③'
const YELLOW = [255, 247, 175]
const ORANGE = [255, 215, 174]

function glyphs(text: string, y: number, { x = 50, size = 14 } = {}): PdfGlyph[] {
  return [...text].map((ch, i) => ({
    ch: UNMAPPED.includes(ch) ? '\u0000' : ch,
    id: UNMAPPED.includes(ch) ? `font/${ch}` : 'font/',
    size,
    x: x + i * WIDTH + WIDTH / 2,
    y,
    width: WIDTH,
  }))
}

function quad(line: string, part: string, y: number) {
  const x0 = 50 + line.indexOf(part) * WIDTH
  const x1 = x0 + part.length * WIDTH
  return [x0, y + 16, x1, y + 16, x0, y - 4, x1, y - 4]
}

describe('extractHighlights', () => {
  it('reads the text under each highlight with the closest Kindle color', async () => {
    const line = 'The crew kept quiet.'
    const highlights = await extractHighlights([
      {
        glyphs: glyphs(line, 700),
        marks: [
          { rgb: [70, 220, 222], quads: [quad(line, 'quiet.', 700)] },
          { rgb: YELLOW, quads: [quad(line, 'crew', 700)] },
        ],
      },
    ])
    expect(highlights).toEqual([
      { text: 'crew', color: 'yellow', page: 1 },
      { text: 'quiet.', color: 'aqua', page: 1 },
    ])
  })

  it('joins the lines of a highlight and drops line-break hyphens', async () => {
    const lines = ['He was nod-', 'ded off at once and', 'slept well.']
    const [highlight] = await extractHighlights([
      {
        glyphs: lines.flatMap((line, i) => glyphs(line, 700 - i * 24)),
        marks: [
          {
            rgb: ORANGE,
            quads: [
              quad(lines[2], 'slept', 652),
              quad(lines[0], 'nod-', 700),
              quad(lines[1], lines[1], 676),
            ],
          },
        ],
      },
    ])
    expect(highlight.text).toBe('nodded off at once and slept')
  })

  it('fills unmapped ligatures from the words they appear in across the book', async () => {
    const lines = ['The ①rst ②oor was ①ne.', 'A digni①ed ②unky le③ early.']
    const highlights = await extractHighlights([
      { glyphs: glyphs(lines[0], 700), marks: [] },
      {
        glyphs: glyphs(lines[1], 700),
        marks: ['digni①ed', '②unky', 'le③'].map((part) => ({
          rgb: YELLOW,
          quads: [quad(lines[1], part, 700)],
        })),
      },
    ])
    expect(highlights.map((h) => h.text)).toEqual(['dignified', 'flunky', 'le�'])
  })

  it('ignores text that is drawn twice', async () => {
    const line = 'A spryly drawn line.'
    const [highlight] = await extractHighlights([
      {
        glyphs: [...glyphs(line, 700), ...glyphs(line, 700)],
        marks: [{ rgb: YELLOW, quads: [quad(line, 'spryly', 700)] }],
      },
    ])
    expect(highlight.text).toBe('spryly')
  })

  it('names chapters from the headings above each highlight', async () => {
    const pages = [
      {
        glyphs: [
          ...glyphs('PROLOGUE', 760, { size: 25 }),
          ...glyphs('Ash fell from the sky.', 700),
        ],
        marks: [{ rgb: YELLOW, quads: [quad('Ash fell from the sky.', 'Ash', 700)] }],
      },
      {
        glyphs: [
          ...glyphs('The prologue ends here.', 780),
          ...glyphs('1', 700, { size: 25 }),
          ...glyphs('The first chapter starts.', 640),
          ...glyphs('2', 18, { size: 18 }),
        ],
        marks: [
          { rgb: YELLOW, quads: [quad('The first chapter starts.', 'starts.', 640)] },
          { rgb: YELLOW, quads: [quad('The prologue ends here.', 'ends', 780)] },
        ],
      },
    ]
    expect((await extractHighlights(pages)).map((h) => [h.text, h.chapter])).toEqual([
      ['Ash', 'Prologue'],
      ['ends', 'Prologue'],
      ['starts.', 'Chapter 1'],
    ])
    expect((await extractHighlights(pages, 'Capítulo')).at(-1)?.chapter).toBe('Capítulo 1')
  })

  it('merges a highlight that continues on the next page', async () => {
    const last = 'It ends on the next'
    const first = 'page of the book. More'
    const highlights = await extractHighlights([
      {
        glyphs: [
          ...glyphs('An opening line.', 700),
          ...glyphs(last, 676),
          ...glyphs('1', 18, { size: 18 }),
        ],
        marks: [{ rgb: ORANGE, quads: [quad(last, 'ends on the next', 676)] }],
      },
      {
        glyphs: glyphs(first, 780),
        marks: [
          { rgb: YELLOW, quads: [quad(first, 'More', 780)] },
          { rgb: ORANGE, quads: [quad(first, 'page of the book.', 780)] },
        ],
      },
    ])
    expect(highlights).toEqual([
      { text: 'ends on the next page of the book.', color: 'orange', page: 1 },
      { text: 'More', color: 'yellow', page: 2 },
    ])
  })

  it('attaches the notes listed in the appended annotations pages', async () => {
    const line = 'The crew was hale.'
    const entry = (text: string, y: number, x = 72, size = 18) => glyphs(text, y, { x, size })
    const highlights = await extractHighlights([
      {
        glyphs: glyphs(line, 700),
        marks: ['crew', 'hale'].map((part) => ({ rgb: YELLOW, quads: [quad(line, part, 700)] })),
      },
      {
        glyphs: [
          ...entry('Annotations (3)', 732, 55, 16),
          ...entry('Part One: The Start', 640, 56),
          ...entry('Page 1 | Highlight (Yellow)', 600),
          ...entry('crew', 570, 87),
          ...entry('Oct 18, 2026', 540, 71, 14),
          ...entry('Note: a ship’s company: its hands', 510),
          ...entry('Oct 12, 2026', 480, 71, 14),
          ...entry('Page 1 | Highlight (Yellow)', 440),
          ...entry('hale', 410, 87),
          ...entry('Oct 18, 2026', 380, 71, 14),
          ...entry('Part Two: Later', 340, 56),
          ...entry('2', 18, 520),
        ],
        marks: [],
      },
    ])
    expect(highlights.map((h) => [h.text, h.note])).toEqual([
      ['crew', 'a ship’s company: its hands'],
      ['hale', undefined],
    ])
  })
})

describe('notebookHtml', () => {
  it('writes a notebook the Kindle HTML importer reads back', () => {
    const html = notebookHtml({ title: 'Dune', author: 'Frank Herbert' }, [
      { text: 'Fear is <the> mind & killer', color: 'orange', page: 12, chapter: 'Chapter 3' },
      { text: 'gom jabbar', color: 'yellow', page: 14, note: 'the high-handed enemy' },
    ])
    expect(kindleHtml.detect(html)).toBe(true)
    const [book] = kindleHtml.parse(html)
    expect(book).toMatchObject({ title: 'Dune', author: 'Frank Herbert' })
    expect(book.highlights).toEqual([
      { text: 'Fear is <the> mind & killer', color: 'orange', chapter: 'Chapter 3', page: '12' },
      { text: 'gom jabbar', color: 'yellow', page: '14', note: 'the high-handed enemy' },
    ])
  })
})

describe('guessBook', () => {
  it('splits a Kindle file name into title and author', () => {
    expect(guessBook('Mistborn (Brandon Sanderson) (Z-Library).pdf')).toEqual({
      title: 'Mistborn',
      author: 'Brandon Sanderson',
    })
    expect(guessBook('Dune.PDF')).toEqual({ title: 'Dune', author: '' })
  })
})
