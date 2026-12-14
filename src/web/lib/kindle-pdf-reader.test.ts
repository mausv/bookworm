import fs from 'node:fs'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { extractHighlights } from './kindle-pdf'
import { readPdfPages } from './kindle-pdf-reader'

const fixture = () =>
  new Uint8Array(fs.readFileSync(new URL('fixtures/kindle-highlights.pdf', import.meta.url)))

describe('readPdfPages', () => {
  it('reports each page and its highlight annotations', async () => {
    const progress: number[][] = []
    const pages = []
    for await (const page of readPdfPages(pdfjs, fixture(), (n, total) =>
      progress.push([n, total])
    )) {
      pages.push(page)
    }
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ])
    expect(pages.map((p) => p.marks.length)).toEqual([3, 0])
    expect(pages[0].marks[1]).toMatchObject({ rgb: [255, 215, 174] })
    expect(pages[0].marks[1].quads).toHaveLength(2)
  })

  it('places glyphs precisely enough to read a Kindle PDF end to end', async () => {
    expect(await extractHighlights(readPdfPages(pdfjs, fixture()))).toEqual([
      { text: 'crew', color: 'yellow', page: 1, chapter: 'Chapter 1', note: "a ship's company" },
      { text: 'dignified', color: 'aqua', page: 1, chapter: 'Chapter 1' },
      { text: 'nodded off', color: 'orange', page: 1, chapter: 'Chapter 1' },
    ])
  })
})
