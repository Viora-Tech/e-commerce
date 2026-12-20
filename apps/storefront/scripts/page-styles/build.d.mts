import type { PageStylesData } from '../../src/lib/page-styles/filter'

export function buildPageStyles(): Promise<{
  data: PageStylesData
  unused: string[]
  css: { shared: string; sections: string; bare: string }
}>
