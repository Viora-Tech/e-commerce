import PageStylesLink from '@/components/theme/page-styles-link'
import { PAGE_STYLES_PATH } from '@/lib/page-styles/link'
import { type PageUnit, requestSheet } from '@/lib/page-styles/request-sheet'
import { sheetHref } from '@/lib/page-styles/serve'

type PageStylesProps = {
  /** Which page this is (`scripts/page-styles/units.mjs`). */
  page: PageUnit
  /** The page's sections as drawn. */
  content?: unknown[] | undefined
  /** HTML an imported theme's sections drew. */
  markup?: string[] | undefined
  /** This page needs the section files, whatever its sections. */
  sectionFiles?: boolean | undefined
}

/**
 * The page's stylesheet: one file with the rules this page can use, in the order of the whole
 * stylesheet (`lib/page-styles/filter.ts`). Every page under the store layout draws this once. On
 * localhost the whole stylesheet comes through Next instead and this only adds the section files.
 */
export default async function PageStyles(props: PageStylesProps) {
  // Hooks
  const sheet = await requestSheet(props)
  const href = sheetHref(sheet)

  // Early returns
  if (!href) {
    return sheet.sections ? (
      <link rel="stylesheet" href={`${PAGE_STYLES_PATH}/dev/sections.css`} precedence="sections" />
    ) : null
  }

  // Render logic
  return <PageStylesLink href={href} />
}
