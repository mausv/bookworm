import type * as Pdfjs from 'pdfjs-dist'
import { extractHighlights, type PdfGlyph, type PdfMark, type PdfPage } from './kindle-pdf'

type Matrix = number[]
type OperatorList = Awaited<ReturnType<Pdfjs.PDFPageProxy['getOperatorList']>>

interface DrawnGlyph {
  unicode: string
  fontChar: string
  width: number
  isSpace: boolean
}

interface Annotation {
  subtype: string
  color: ArrayLike<number> | null
  quadPoints?: ArrayLike<number> | null
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ]
}

// Replays the page's text operators, tracking the PDF text state, to place every glyph on the page.
function glyphsOf(OPS: typeof Pdfjs.OPS, { fnArray, argsArray }: OperatorList) {
  const glyphs: PdfGlyph[] = []
  const saved: Matrix[] = []
  let ctm = IDENTITY
  let textMatrix = IDENTITY
  let x = 0
  let y = 0
  let lineX = 0
  let lineY = 0
  let font = ''
  let size = 0
  let charSpacing = 0
  let wordSpacing = 0
  let scale = 1
  let leading = 0
  const moveLine = (dx: number, dy: number) => {
    x = lineX += dx
    y = lineY += dy
  }

  fnArray.forEach((fn, index) => {
    const args = argsArray[index]
    switch (fn) {
      case OPS.save:
        saved.push(ctm)
        break
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
        ctm = saved.pop() ?? ctm
        break
      case OPS.transform:
        ctm = multiply(args, ctm)
        break
      case OPS.paintFormXObjectBegin:
        saved.push(ctm)
        if (args[0]) ctm = multiply(args[0], ctm)
        break
      case OPS.beginText:
        textMatrix = IDENTITY
        x = y = lineX = lineY = 0
        break
      case OPS.setFont:
        font = args[0]
        size = args[1]
        break
      case OPS.setCharSpacing:
        charSpacing = args[0]
        break
      case OPS.setWordSpacing:
        wordSpacing = args[0]
        break
      case OPS.setHScale:
        scale = args[0] / 100
        break
      case OPS.setLeading:
        leading = -args[0]
        break
      case OPS.setTextMatrix:
        textMatrix = Array.from(args[0])
        x = y = lineX = lineY = 0
        break
      case OPS.moveText:
        moveLine(args[0], args[1])
        break
      case OPS.setLeadingMoveText:
        leading = args[1]
        moveLine(args[0], args[1])
        break
      case OPS.nextLine:
        moveLine(0, leading)
        break
      case OPS.showText: {
        const items: (DrawnGlyph | number)[] = args[0]
        const m = multiply(textMatrix, ctm)
        let advance = 0
        for (const item of items) {
          if (typeof item === 'number') {
            advance -= (item * size) / 1000
            continue
          }
          const width = (item.width * size) / 1000 + charSpacing + (item.isSpace ? wordSpacing : 0)
          const centre = x + (advance + width / 2) * scale
          glyphs.push({
            ch: item.unicode,
            id: `${font}/${item.fontChar}`,
            size: size * Math.hypot(m[2], m[3]),
            x: centre * m[0] + y * m[2] + m[4],
            y: centre * m[1] + y * m[3] + m[5],
            width: width * scale * Math.hypot(m[0], m[1]),
          })
          advance += width
        }
        x += advance * scale
        break
      }
    }
  })
  return glyphs
}

function marksOf(annotations: Annotation[]) {
  const marks: PdfMark[] = []
  for (const { subtype, color, quadPoints } of annotations) {
    if (subtype !== 'Highlight' || !color || !quadPoints) continue
    const points = Array.from(quadPoints)
    const quads: number[][] = []
    for (let i = 0; i < points.length; i += 8) quads.push(points.slice(i, i + 8))
    marks.push({ rgb: Array.from(color), quads })
  }
  return marks
}

export async function* readPdfPages(
  pdfjs: Pick<typeof Pdfjs, 'getDocument' | 'OPS' | 'AnnotationMode' | 'VerbosityLevel'>,
  data: Uint8Array,
  onPage?: (page: number, total: number) => void
): AsyncGenerator<PdfPage> {
  const task = pdfjs.getDocument({ data, verbosity: pdfjs.VerbosityLevel.ERRORS })
  try {
    const doc = await task.promise
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number)
      const [operators, annotations] = await Promise.all([
        page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE }),
        page.getAnnotations(),
      ])
      page.cleanup()
      onPage?.(number, doc.numPages)
      yield { glyphs: glyphsOf(pdfjs.OPS, operators), marks: marksOf(annotations) }
    }
  } finally {
    await task.destroy()
  }
}

export async function readKindlePdf(
  file: File,
  chapterWord: string,
  onPage: (page: number, total: number) => void
) {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const data = new Uint8Array(await file.arrayBuffer())
  return extractHighlights(readPdfPages(pdfjs, data, onPage), chapterWord)
}
