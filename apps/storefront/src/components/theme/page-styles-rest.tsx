import PageStylesLink from '@/components/theme/page-styles-link'
import { drawnSheet, leavesOut } from '@/lib/page-styles/request-sheet'
import { sheetHref } from '@/lib/page-styles/serve'

type PageStylesRestProps = {
  /** An imported theme's section that was drawn after the page's stylesheet was chosen. */
  html: string
}

/**
 * The whole stylesheet, when a section that came late has a class the page's own one leaves out:
 * markup a merchant typed into it, as the theme's files are all read before (`markup-words.ts`).
 */
export default async function PageStylesRest({ html }: PageStylesRestProps) {
  // Hooks
  const sheet = drawnSheet()

  // Early returns
  if (!sheet || !leavesOut(sheet, html)) return null
  const href = sheetHref({ whole: true, sections: sheet.sections })
  if (!href) return null

  // Render logic
  return <PageStylesLink href={href} />
}
