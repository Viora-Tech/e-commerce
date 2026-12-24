import { addTranslations } from '@/lib/copy'

/**
 * The Hindi overlays for the screens this app has, in their own chunk. The Next admin's
 * `loadHindi()` imports every overlay (data/hi/index.ts), which pulls in every copy file and
 * the packages they import: about 3 MB. Only the files below are on the Orders screens.
 * Add an overlay here when a screen that uses its copy is ported.
 */
export function loadHindi(): Promise<void> {
  return Promise.all([
    import('@/data/hi/orders'),
    import('@/data/hi/order-detail'),
    import('@/data/hi/order-cards'),
    import('@/data/hi/table'),
    import('@/data/hi/navigation'),
    import('@/data/hi/login'),
    import('@/data/hi/billing'),
    import('@/data/hi/common'),
    import('@/data/hi/growth'),
    import('@/data/hi/sales-channels'),
  ]).then((files) => addTranslations(files.flatMap((f) => f.default)))
}
