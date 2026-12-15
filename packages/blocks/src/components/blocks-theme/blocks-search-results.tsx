import { useEffect, useState } from 'react'
import { blocksHeaderContent } from '../../data/blocks-header'
import { SEARCH_PANEL } from './blocks-header-styles'
import BlocksMiniRow from './blocks-mini-row'
import type { MiniProduct } from './collection-preview'

type BlocksSearchResultsProps = { term: string }

const copy = blocksHeaderContent.search
const DEBOUNCE_MS = 200

/** Products matching what is typed in the search panel; the last ones stay while more load. */
export default function BlocksSearchResults({ term }: BlocksSearchResultsProps) {
  // Hooks
  const [found, setFound] = useState<{ term: string; products: MiniProduct[] } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/search/suggest?q=${encodeURIComponent(term)}`, {
          signal: controller.signal,
        })
        setFound({ term, products: res.ok ? ((await res.json()) as MiniProduct[]) : [] })
      } catch {
        // Aborted by the next keystroke, or offline: keep what is shown.
      }
    }, DEBOUNCE_MS)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [term])

  // Early returns
  if (!found) return null

  // Render logic
  return (
    <div aria-live="polite">
      <p className={SEARCH_PANEL.heading}>
        {found.products.length ? copy.results : copy.none(found.term)}
      </p>
      <ul className={SEARCH_PANEL.rows}>
        {found.products.map((p) => (
          <BlocksMiniRow key={p.handle} product={p} />
        ))}
      </ul>
      {found.products.length ? (
        <a
          href={`/search?q=${encodeURIComponent(found.term)}`}
          className="mt-6! inline-block text-sm font-medium text-(--foreground)! underline"
        >
          {copy.seeAll(found.term)}
        </a>
      ) : null}
    </div>
  )
}
