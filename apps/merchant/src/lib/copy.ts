import { useLocale } from './locale'

/** A translation of an English copy object: the same keys, any of them may be left out. */
export type Overlay<T> = { [K in keyof T]?: T[K] extends string ? string : Overlay<T[K]> }

function merge<T>(base: T, overlay: Overlay<T> | undefined): T {
  if (!overlay) return base
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [key, value] of Object.entries(overlay)) {
    const own = out[key]
    out[key] =
      typeof value === 'object' && value !== null && typeof own === 'object'
        ? merge(own, value as Overlay<typeof own>)
        : value
  }
  return out as T
}

/** The copy in the member's language: English with the Hindi overlay on top. */
export function useCopy<T>(en: T, hi?: Overlay<T>): T {
  const locale = useLocale()
  return locale === 'hi' ? merge(en, hi) : en
}

/** Fills `{name}` slots: fill('{n} to ship', { n: 6 }) -> "6 to ship". */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''))
}
