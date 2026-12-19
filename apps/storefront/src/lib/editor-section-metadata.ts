import type { SectionMetadata } from '@commerce/blocks/puck'

/**
 * The metadata one of our own sections is drawn with when Customize's canvas redraws it alone
 * (`editor-section-render.tsx`). Always design mode: this path only serves the editor, and a block
 * with editor-only hints (a Menu block with no menu shows "Pick a menu") must look the same after
 * an edit as on the first full page load, not vanish as on the live store. `routeOnly` answers
 * the keys only the route can fill (the page's product …); `pageOnly` the ones that always need
 * the whole page (a collection's listing). Those two are not enumerable: Puck copies the metadata
 * for every block that looks something up, and that copy alone must not count as a block reading the
 * listing, or a section with a product grid or a stock count never draws on its own. Pure.
 */
export function editorSectionMetadata(
  renderers: NonNullable<SectionMetadata['renderers']>,
  newsletterAction: SectionMetadata['newsletterAction'],
  routeOnly: () => undefined,
  pageOnly: () => undefined = routeOnly,
): SectionMetadata {
  const metadata = {
    renderers,
    newsletterAction,
    designMode: true,
    get product() {
      return routeOnly()
    },
    get productActions() {
      return routeOnly()
    },
    get appBlockContext() {
      return routeOnly()
    },
  } as SectionMetadata
  const page = { enumerable: false, configurable: true, get: pageOnly }
  return Object.defineProperties(metadata, {
    browseView: page,
    cartView: page,
    articleView: page,
    pageView: page,
    blogView: page,
  })
}
