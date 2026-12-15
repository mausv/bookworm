import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileUp, X } from 'lucide-react'
import { type DragEvent, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { normalizeText } from '@/importers/text'
import { api, importFiles } from '@/web/lib/api'
import { asLocale, translate, useLocale, useT } from '@/web/lib/i18n'
import { guessBook, notebookHtml } from '@/web/lib/kindle-pdf'
import { invalidateReading } from '@/web/lib/queries'
import type { Book, ImportResult } from '@/web/lib/types'
import { cn } from '@/web/lib/utils'

const ACCEPT = '.html,.htm,.txt,.json,.pdf,.sqlite,.db'
const NEW_BOOK = 'new'

interface PdfBook {
  id: string
  title: string
  author: string
}

interface Item {
  file: File
  book?: PdfBook
}

function toItem(file: File): Item {
  return /\.pdf$/i.test(file.name) ? { file, book: { id: '', ...guessBook(file.name) } } : { file }
}

function selectedBookId(book: PdfBook, shelf: Book[]) {
  const title = normalizeText(book.title)
  return book.id || shelf.find((b) => normalizeText(b.title) === title)?.id || NEW_BOOK
}

export function ImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const { locale } = useLocale()
  const queryClient = useQueryClient()
  const [items, setItems] = useState<Item[]>([])
  const [source, setSource] = useState('')
  const [dragging, setDragging] = useState(false)
  const [progress, setProgress] = useState('')
  const [results, setResults] = useState<ImportResult[]>()

  const hasPdf = items.some((item) => item.book)
  const books = useQuery({
    queryKey: ['books'],
    queryFn: () => api<{ books: Book[] }>('/books'),
    enabled: hasPdf,
  })
  const shelf = books.data?.books ?? []

  async function toNotebook(file: File, book: PdfBook) {
    const target = shelf.find((b) => b.id === selectedBookId(book, shelf))
    const { readKindlePdf } = await import('@/web/lib/kindle-pdf-reader')
    const highlights = await readKindlePdf(
      file,
      translate(asLocale(target?.language) ?? locale, 'common.chapter'),
      (page, total) => setProgress(t('import.reading', { name: file.name, page, total }))
    )
    if (!highlights.length) throw new Error(t('import.pdfEmpty', { name: file.name }))
    const html = notebookHtml(
      {
        title: target?.title ?? book.title.trim(),
        author: target ? (target.author ?? '') : book.author.trim(),
      },
      highlights
    )
    return new File([html], file.name.replace(/\.pdf$/i, '.html'), { type: 'text/html' })
  }

  const upload = useMutation({
    mutationFn: async () => {
      const files: File[] = []
      for (const { file, book } of items) files.push(book ? await toNotebook(file, book) : file)
      return importFiles(files, source || undefined)
    },
    onSuccess: ({ results }) => {
      setResults(results)
      setItems([])
      void invalidateReading(queryClient)
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => setProgress(''),
  })

  function addFiles(list: FileList | null) {
    if (!list) return
    setResults(undefined)
    setItems((current) => [...current, ...Array.from(list, toItem)])
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    addFiles(event.dataTransfer.files)
  }

  function changeOpen(next: boolean) {
    if (!next) {
      setItems([])
      setResults(undefined)
    }
    onOpenChange(next)
  }

  const ready =
    items.length > 0 &&
    (!hasPdf || books.isSuccess) &&
    items.every(
      ({ book }) => !book || selectedBookId(book, shelf) !== NEW_BOOK || book.title.trim()
    )

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl">{t('import.title')}</DialogTitle>
          <DialogDescription>{t('import.description')}</DialogDescription>
        </DialogHeader>

        <label
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors has-focus-visible:border-ring',
            dragging ? 'border-primary bg-primary/5' : 'border-input hover:bg-muted/50'
          )}
        >
          <FileUp aria-hidden className="size-6 text-muted-foreground" />
          <span className="font-medium">{t('import.choose')}</span>
          <span className="text-sm text-muted-foreground">{t('import.extensions')}</span>
          <input
            type="file"
            multiple
            accept={ACCEPT}
            className="sr-only"
            onChange={(e) => {
              addFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </label>

        {items.length > 0 && (
          <ul className="space-y-2">
            {items.map(({ file, book }, i) => (
              <li key={`${file.name}-${i}`} className="space-y-2 text-sm">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('import.remove', { name: file.name })}
                    disabled={upload.isPending}
                    onClick={() => setItems((current) => current.filter((_, j) => j !== i))}
                  >
                    <X />
                  </Button>
                </div>
                {book && books.isSuccess && (
                  <PdfBookFields
                    id={`import-book-${i}`}
                    book={book}
                    shelf={shelf}
                    onChange={(next) =>
                      setItems((current) =>
                        current.map((item, j) => (j === i ? { ...item, book: next } : item))
                      )
                    }
                  />
                )}
              </li>
            ))}
          </ul>
        )}

        {hasPdf && <p className="text-sm text-muted-foreground">{t('import.pdfNote')}</p>}

        <div className="space-y-1.5">
          <Label htmlFor="import-source">{t('import.format')}</Label>
          <NativeSelect
            id="import-source"
            className="w-full"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="">{t('import.detect')}</option>
            <option value="kindle-html">{t('import.kindleHtml')}</option>
            <option value="clippings">{t('source.clippings')}</option>
            <option value="readest">{t('import.readest')}</option>
            <option value="koreader">{t('import.koreader')}</option>
            <option value="kobo">{t('import.kobo')}</option>
            <option value="apple-books">{t('import.appleBooks')}</option>
          </NativeSelect>
        </div>

        {progress && (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {progress}
          </p>
        )}

        {results && <ImportResults results={results} onNavigate={() => changeOpen(false)} />}

        <DialogFooter>
          <Button variant="outline" onClick={() => changeOpen(false)}>
            {results ? t('common.done') : t('common.cancel')}
          </Button>
          <Button disabled={!ready || upload.isPending} onClick={() => upload.mutate()}>
            {upload.isPending ? t('import.importing') : t('import.button')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PdfBookFields({
  id,
  book,
  shelf,
  onChange,
}: {
  id: string
  book: PdfBook
  shelf: Book[]
  onChange: (book: PdfBook) => void
}) {
  const t = useT()
  const selected = selectedBookId(book, shelf)
  return (
    <div className="space-y-2 rounded-lg border border-input p-3">
      <div className="space-y-1.5">
        <Label htmlFor={id}>{t('add.book')}</Label>
        <NativeSelect
          id={id}
          className="w-full"
          value={selected}
          onChange={(e) => onChange({ ...book, id: e.target.value })}
        >
          {shelf.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
          <option value={NEW_BOOK}>{t('add.newBook')}</option>
        </NativeSelect>
      </div>
      {selected === NEW_BOOK && (
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-title`}>{t('book.title')}</Label>
            <Input
              id={`${id}-title`}
              value={book.title}
              onChange={(e) => onChange({ ...book, id: NEW_BOOK, title: e.target.value })}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-author`}>{t('book.author')}</Label>
            <Input
              id={`${id}-author`}
              value={book.author}
              onChange={(e) => onChange({ ...book, id: NEW_BOOK, author: e.target.value })}
            />
          </div>
        </div>
      )}
    </div>
  )
}

function ImportResults({
  results,
  onNavigate,
}: {
  results: ImportResult[]
  onNavigate: () => void
}) {
  const t = useT()
  return (
    <ul className="space-y-3" aria-live="polite">
      {results.map((result, i) => (
        <li key={`${result.file}-${i}`} className="space-y-1">
          <p className="truncate text-sm font-medium">{result.file}</p>
          {'error' in result ? (
            <p className="text-sm text-destructive">{result.error}</p>
          ) : (
            <ul className="space-y-1">
              {result.books.map((b) => (
                <li key={b.bookId} className="text-sm">
                  <Link
                    to={`/books/${b.bookId}`}
                    onClick={onNavigate}
                    className="font-heading text-base italic underline-offset-4 hover:underline"
                  >
                    {b.title}
                  </Link>
                  <span className="block text-muted-foreground">
                    {t('import.summary', {
                      added: b.added,
                      updated: b.updated,
                      unchanged: b.unchanged,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  )
}
