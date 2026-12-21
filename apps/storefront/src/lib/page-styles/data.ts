import type { PageStylesData } from './filter'

/**
 * Stands in for `data.generated.mjs` (`scripts/page-styles/build.mjs`) where pages keep the whole
 * stylesheet: localhost and tests. `next.config.ts` swaps the generated file in for a production
 * build, and on localhost with `PAGE_STYLES=on`.
 */
const data: PageStylesData | null = null

export default data as PageStylesData | null
