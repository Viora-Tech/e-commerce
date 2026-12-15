/**
 * SOURCE OF TRUTH: how a section's entrance animation looks — WHAT: where each one starts, its
 * timing, and `playEntrance`, which plays it once on a section already on the page / WHY: the
 * storefront's reveal (`components/section-reveal.tsx`) and Customize's Preview button, on the
 * drawn canvas and on the store-page canvas, must show the same motion.
 */
import type { EntranceAnimation } from './section-settings'

type Pose = { opacity: number; y?: number; scale?: number }

/** Where each entrance starts; every one ends at opacity 1 and no transform. */
export const ENTRANCE_FROM: Record<Exclude<EntranceAnimation, 'none'>, Pose> = {
  fade: { opacity: 0 },
  'slide-up': { opacity: 0, y: 24 },
  zoom: { opacity: 0, scale: 0.96 },
}

export const ENTRANCE_TIMING = { duration: 0.5, ease: [0.16, 1, 0.3, 1] as const }

export function entranceTransform(pose: Pose): string {
  if (pose.y !== undefined) return `translateY(${pose.y}px)`
  if (pose.scale !== undefined) return `scale(${pose.scale})`
  return ''
}

/**
 * Plays `animation` once on a section in the editor's canvas, on the part the storefront moves:
 * the content inside the section's frame (its background stays put), else the section's own box.
 */
export function playEntrance(section: Element | null | undefined, animation: string): void {
  const from = ENTRANCE_FROM[animation as keyof typeof ENTRANCE_FROM]
  const view = section?.ownerDocument.defaultView
  if (!section || !from || !view) return
  if (view.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const frame = section.classList.contains('section-frame')
    ? section
    : section.querySelector('.section-frame')
  // A Blocks theme section: its content, after the background picture (`aria-hidden`).
  const blocks = section.matches('[data-bk-root]')
    ? section
    : section.querySelector('[data-bk-root]')
  const content =
    blocks && [...blocks.children].find((el) => el.getAttribute('aria-hidden') !== 'true')
  const target = frame?.lastElementChild ?? content ?? section.firstElementChild ?? section
  target.animate(
    [
      { opacity: from.opacity, transform: entranceTransform(from) || 'none' },
      { opacity: 1, transform: 'none' },
    ],
    {
      duration: ENTRANCE_TIMING.duration * 1000,
      easing: `cubic-bezier(${ENTRANCE_TIMING.ease.join(',')})`,
    },
  )
}
