import type { BlocksBrowseView } from '../../types'

/** The listing's address with another sort, filters and words kept (page back to 1). Pure. */
export function sortHref(view: Pick<BlocksBrowseView, 'pageHref'>, sort: string): string {
  const url = new URL(view.pageHref.replace('{page}', '1'), 'http://x')
  url.searchParams.delete('page')
  url.searchParams.set('sort_by', sort)
  return `${url.pathname}${url.search}`
}
