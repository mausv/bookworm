import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Trash2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { LORE_KINDS } from '@/shared/types'
import { ConfirmDialog } from '@/web/components/confirm-dialog'
import { HiddenNotes, LoreQuote } from '@/web/components/lore-entries'
import { api } from '@/web/lib/api'
import { useT } from '@/web/lib/i18n'
import { invalidateReading } from '@/web/lib/queries'
import { cutoffQuery, seriesCutoff, useReadUpTo } from '@/web/lib/read-up-to'
import type { SeriesDetail, SeriesLore } from '@/web/lib/types'

export function SeriesPage() {
  const t = useT()
  const { id = '' } = useParams()
  const series = useQuery({
    queryKey: ['series', id],
    queryFn: () => api<{ series: SeriesDetail }>(`/series/${id}`),
  })

  if (series.isPending) return null
  if (series.error) {
    return (
      <div className="mx-auto max-w-2xl space-y-2">
        <p className="text-destructive">{series.error.message}</p>
        <Link to="/" className="text-primary underline underline-offset-4">
          {t('common.backToLibrary')}
        </Link>
      </div>
    )
  }
  return <SeriesView series={series.data.series} />
}

function SeriesView({ series }: { series: SeriesDetail }) {
  const t = useT()
  return (
    <div className="mx-auto max-w-2xl space-y-10">
      <SeriesHeader series={series} />
      <section className="space-y-3">
        <h2 className="text-lg text-muted-foreground italic">{t('series.books')}</h2>
        <ol className="divide-y">
          {series.books.map((book) => (
            <li key={book.id}>
              <Link
                to={`/books/${book.id}?tab=lore&view=entries`}
                className="group flex items-baseline gap-3 rounded-md py-3 focus-visible:outline-offset-4"
              >
                <span className="w-6 text-right text-muted-foreground tabular-nums">
                  {book.seriesPosition}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-heading text-xl leading-snug group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">
                    {book.title}
                  </span>
                  {book.author && (
                    <span className="block text-muted-foreground italic">{book.author}</span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>
      <SeriesWiki series={series} />
    </div>
  )
}

function SeriesHeader({ series }: { series: SeriesDetail }) {
  const t = useT()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState<string>()
  const [confirming, setConfirming] = useState(false)

  const rename = useMutation({
    mutationFn: (next: string) =>
      api(`/series/${series.id}`, { method: 'PATCH', json: { name: next } }),
    onSuccess: async () => {
      await invalidateReading(queryClient)
      setName(undefined)
    },
    onError: (error) => toast.error(error.message),
  })

  const ungroup = useMutation({
    mutationFn: () => api(`/series/${series.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      navigate('/', { replace: true })
      await invalidateReading(queryClient)
    },
    onError: (error) => toast.error(error.message),
  })

  if (name !== undefined) {
    function submit(event: FormEvent) {
      event.preventDefault()
      if (name) rename.mutate(name.trim())
    }
    return (
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="series-name">{t('series.name')}</Label>
          <Input
            id="series-name"
            className="font-heading text-xl"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setName(undefined)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={rename.isPending || !name.trim()}>
            {rename.isPending ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </form>
    )
  }

  return (
    <header className="flex items-start gap-3">
      <h1 className="min-w-0 flex-1 text-3xl leading-tight text-balance sm:text-4xl">
        {series.name}
      </h1>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('series.rename')}
        onClick={() => setName(series.name)}
      >
        <Pencil />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('series.ungroup')}
        onClick={() => setConfirming(true)}
      >
        <Trash2 />
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('series.ungroupTitle', { name: series.name })}
        description={t('series.ungroupDescription')}
        confirmLabel={t('series.ungroup')}
        pending={ungroup.isPending}
        onConfirm={() => ungroup.mutate()}
      />
    </header>
  )
}

function SeriesWiki({ series }: { series: SeriesDetail }) {
  const t = useT()
  const [stored, setUpTo] = useReadUpTo(`series.${series.id}`)
  const cutoff = seriesCutoff(stored, series.books)
  const query = useQuery({
    queryKey: ['lore', 'series', series.id, cutoff],
    queryFn: () => api<{ lore: SeriesLore[] }>(`/series/${series.id}/lore${cutoffQuery(cutoff)}`),
    placeholderData: keepPreviousData,
  })

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-2xl">{t('series.wiki')}</h2>
        <div className="w-full space-y-1.5 sm:w-64">
          <Label htmlFor="series-up-to">{t('lore.readUpTo')}</Label>
          <NativeSelect
            id="series-up-to"
            className="w-full"
            value={cutoff ? stored : ''}
            onChange={(e) => setUpTo(e.target.value)}
          >
            <option value="">{t('lore.everything')}</option>
            {series.books.map((book) => (
              <optgroup key={book.id} label={book.title}>
                {book.chapters.map((c) => (
                  <option key={c.id} value={`${book.id}:${c.id}`}>
                    {c.title}
                  </option>
                ))}
                <option value={book.id}>{t('lore.wholeBook', { title: book.title })}</option>
              </optgroup>
            ))}
          </NativeSelect>
        </div>
      </div>
      {query.error && <p className="text-destructive">{query.error.message}</p>}
      {query.data && !query.data.lore.length && (
        <p className="text-muted-foreground">{t(cutoff ? 'lore.nothingYet' : 'series.empty')}</p>
      )}
      {LORE_KINDS.map((kind) => {
        const ofKind = query.data?.lore.filter((e) => e.kind === kind) ?? []
        if (!ofKind.length) return null
        return (
          <section key={kind} className="space-y-6">
            <h3 className="text-lg text-muted-foreground italic">{t(`lore.kinds.${kind}`)}</h3>
            <ul className="space-y-8">
              {ofKind.map((entry) => (
                <li key={entry.name} className="space-y-4">
                  <h4 className="font-heading text-2xl leading-tight">{entry.name}</h4>
                  {entry.parts.map((part) => (
                    <SeriesLorePart key={part.id} part={part} />
                  ))}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </section>
  )
}

function SeriesLorePart({ part }: { part: SeriesLore['parts'][number] }) {
  const [revealed, setRevealed] = useState(false)
  return (
    <div className="space-y-2">
      <Link
        to={`/books/${part.bookId}?tab=lore&view=entries`}
        className="text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        {part.bookTitle}
      </Link>
      {part.spoiler && part.body && !revealed ? (
        <HiddenNotes onShow={() => setRevealed(true)} />
      ) : (
        part.body && <p className="whitespace-pre-wrap">{part.body}</p>
      )}
      {part.highlights.length > 0 && (
        <ul className="space-y-3">
          {part.highlights.map((h) => (
            <li key={h.id} className="border-l-[3px] border-lore pl-3">
              <LoreQuote highlight={h} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
