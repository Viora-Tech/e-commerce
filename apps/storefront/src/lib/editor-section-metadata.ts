import type { SectionMetadata } from '@commerce/blocks/puck'

/**
 * The metadata one of our own sections is drawn with when Customize's canvas redraws it alone
 * (`editor-section-render.tsx`). Always design mode: this path only serves the editor, and a block
 * with editor-only hints (a Menu block with no menu shows "Pick a menu") must look the same after
 * an edit as on the first full page load, not vanish as on the live store. `routeOnly` answers
 * the keys only the route can fill (the page's product …); `pageOnly` the ones that always need
 * the whole page (a collection's listing). Pure.
 */
export function editorSectionMetadata(
  renderers: NonNullable<SectionMetadata['renderers']>,
  newsletterAction: SectionMetadata['newsletterAction'],
  routeOnly: () => undefined,
  pageOnly: () => undefined = routeOnly,
): SectionMetadata {
  return {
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
    get browseView() {
      return pageOnly()
    },
    get cartView() {
      return pageOnly()
    },
  } as SectionMetadata
}
