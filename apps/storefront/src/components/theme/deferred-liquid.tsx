import LiquidHtml from '@/components/theme/liquid-html'
import type { LiquidSectionHtml } from '@/lib/liquid-theme'
import PageStylesRest from './page-styles-rest'

type DeferredLiquidProps = {
  /** The rendering of the page's later sections (`renderTemplate`), shared by all of them. */
  sections: Promise<Map<string, LiquidSectionHtml> | null>
  /** This section's Puck id. */
  id: string
  /** Carry the markup in the RSC payload (`LiquidHtml`). */
  inline?: boolean | undefined
}

/**
 * One of an imported theme's sections past the page's split: waits for the later sections'
 * render inside the template's Suspense boundary, so the first sections stream without it.
 */
export default async function DeferredLiquid({ sections, id, inline }: DeferredLiquidProps) {
  // Hooks
  const section = (await sections)?.get(id)

  // Early returns
  if (!section) return null

  return (
    <>
      <PageStylesRest html={section.html} />
      <LiquidHtml {...section} inline={inline} />
    </>
  )
}
