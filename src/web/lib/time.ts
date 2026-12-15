const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 24 * 60 * 60 * 1000],
  ['hour', 60 * 60 * 1000],
  ['minute', 60 * 1000],
]

export function timeAgo(ms: number, locale: string, now = Date.now()) {
  const elapsed = Math.max(0, now - ms)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  for (const [unit, size] of UNITS) {
    if (elapsed >= size) return format.format(-Math.floor(elapsed / size), unit)
  }
  return format.format(0, 'second')
}

export function timeUntil(ms: number, locale: string, now = Date.now()) {
  const ahead = Math.max(0, ms - now)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
  for (const [unit, size] of UNITS) {
    if (ahead >= size) return format.format(Math.round(ahead / size), unit)
  }
  return format.format(0, 'second')
}
