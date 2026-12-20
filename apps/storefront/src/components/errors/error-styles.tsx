import PageStylesLink from '@/components/theme/page-styles-link'
import { SECTION_FILES_ATTR, wholeSheetNow } from '@/lib/page-styles/link'

/**
 * The whole stylesheet for a page that failed: the page that would have linked its own was never
 * drawn. Only ever drawn in the browser, inside the store's layout or with none.
 */
export default function ErrorStyles() {
  // Render logic
  const main = typeof document === 'undefined' ? null : document.getElementById('MainContent')
  const href = wholeSheetNow(main === null || main.hasAttribute(SECTION_FILES_ATTR))
  return <PageStylesLink href={href} />
}
