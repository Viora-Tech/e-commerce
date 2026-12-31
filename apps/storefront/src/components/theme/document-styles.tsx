import { PAGE_STYLES_GROUP } from '@/lib/page-styles/link'
import { unitSheetHref } from '@/lib/page-styles/serve'

type DocumentStylesProps = {
  /** The document's name in `scripts/page-styles/units.mjs`. */
  page: 'cart' | 'chat' | 'contract' | 'form' | 'password'
}

/** The stylesheet of a document outside the store layout: the cart and chat frames, a contract, the lock. */
export default function DocumentStyles({ page }: DocumentStylesProps) {
  // Render logic
  const href = unitSheetHref(`page:${page}`)
  return href ? <link rel="stylesheet" href={href} precedence={PAGE_STYLES_GROUP} /> : null
}
