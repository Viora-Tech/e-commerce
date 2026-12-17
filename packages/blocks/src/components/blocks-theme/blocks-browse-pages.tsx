import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import Icon from '../icon'
import { PAGES } from './blocks-browse-styles'
import { PAGES_SQUARE } from './blocks-listing-styles'
import { BK, BUTTON } from './blocks-theme-styles'

/** `squares`: the numbers as larger squares with arrows for Previous and Next. */
export type PagingStyle = 'numbers' | 'button' | 'squares'

type BlocksBrowsePagesProps = {
  view: Pick<BlocksBrowseView, 'page' | 'pages' | 'pageHref'>
  look?: PagingStyle | undefined
}

/** The pages to list: the first, the last and two either side of this one; 0 is a gap. */
const pagesAround = (page: number, pages: number): number[] => {
  const out: number[] = []
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 2) out.push(n)
    else if (out[out.length - 1] !== 0) out.push(0)
  }
  return out
}

/** A page of the listing. */
const pageLink = (view: Pick<BlocksBrowseView, 'pageHref'>, n: number) =>
  view.pageHref.replace('{page}', String(n))

/**
 * Paging: page numbers with Previous and Next, or one Load more button that opens the next page
 * (filters and sort kept). Nothing on a listing of one page.
 */
export default function BlocksBrowsePages({ view, look = 'numbers' }: BlocksBrowsePagesProps) {
  // Early returns
  if (view.pages <= 1) return null

  // Render logic
  const last = view.page >= view.pages
  const squares = look === 'squares'
  const S = squares ? PAGES_SQUARE : PAGES
  const ring = squares ? ` ${BK.focus}` : ''

  return look === 'button' ? (
    <div className={`${PAGES.root} flex-col gap-2`}>
      <p className={`m-0 ${PAGES.status}`}>{copy.ui.pageOf(view.page, view.pages)}</p>
      {last ? null : (
        <a
          href={pageLink(view, view.page + 1)}
          className={`${BUTTON.base} ${BUTTON.outline}`}
          rel="next"
        >
          {copy.ui.loadMore}
        </a>
      )}
    </div>
  ) : (
    <nav className={S.root} aria-label={copy.ui.pageOf(view.page, view.pages)}>
      {view.page > 1 ? (
        <a href={pageLink(view, view.page - 1)} className={`${S.edge}${ring}`} rel="prev">
          {squares ? (
            <>
              <span className="sr-only">{copy.ui.previous}</span>
              <span aria-hidden className="rotate-90">
                <Icon name="chevron-down" size={16} />
              </span>
            </>
          ) : (
            copy.ui.previous
          )}
        </a>
      ) : null}
      {pagesAround(view.page, view.pages).map((n, i) =>
        n === 0 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: gaps have no number of their own.
          <span key={`gap-${i}`} className={S.gap}>
            …
          </span>
        ) : n === view.page ? (
          <span key={n} className={S.current} aria-current="page">
            {n}
          </span>
        ) : (
          <a
            key={n}
            href={pageLink(view, n)}
            className={`${S.page}${ring}`}
            aria-label={copy.ui.page(n)}
          >
            {n}
          </a>
        ),
      )}
      {last ? null : (
        <a href={pageLink(view, view.page + 1)} className={`${S.edge}${ring}`} rel="next">
          {squares ? (
            <>
              <span className="sr-only">{copy.ui.next}</span>
              <span aria-hidden className="-rotate-90">
                <Icon name="chevron-down" size={16} />
              </span>
            </>
          ) : (
            copy.ui.next
          )}
        </a>
      )}
    </nav>
  )
}
