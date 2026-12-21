/** Where the page stylesheets are served (`app/api/page-styles/[version]/[file]/route.ts`). */
export const PAGE_STYLES_PATH = '/api/page-styles'

/** React's group for them in the head; `PageStylesLink` finds them by it. */
export const PAGE_STYLES_GROUP = 'page'

/** On `<main>` when the page's sections use the section files, for the error screen. */
export const SECTION_FILES_ATTR = 'data-section-files'

/**
 * The whole stylesheet as it is now, for a screen that cannot say what it needs and does not know
 * the version (a page that failed). Cached briefly, as it changes with a release.
 */
export const wholeSheetNow = (sections: boolean) =>
  `${PAGE_STYLES_PATH}/now/${sections ? 'all' : 'shared'}.css`
