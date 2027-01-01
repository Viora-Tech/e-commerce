/**
 * SOURCE OF TRUTH: a Blocks theme section's background, padding and animation in the inspector.
 * Their fields carry `box` (`sectionGroupShape` in `packages/blocks`): the editor draws one control
 * per box, the same ones as the older sections' settings, over the section's own props. Pure.
 */
export type SectionBox = 'background' | 'padding' | 'animation' | 'css'

export function boxOf(field: unknown): SectionBox | null {
  const box = (field as { box?: unknown } | null | undefined)?.box
  return box === 'background' || box === 'padding' || box === 'animation' || box === 'css'
    ? box
    : null
}

type Props = Record<string, unknown>
type Image = { url?: string; alt?: string }

/** A section's saved background, as `BackgroundField` reads it. */
export function backgroundOf(props: Props): { colour: string; image: Image } {
  const colours = (props.colours ?? {}) as { background?: string }
  // A footer saved before its colour settings kept the background on its own prop.
  const legacy = typeof props.background === 'string' ? props.background : ''
  return {
    colour: colours.background || legacy,
    image: (props.backgroundImage ?? {}) as Image,
  }
}

/** `BackgroundField`'s edit as this section's props. */
export function backgroundPatch(props: Props, patch: Props): Props {
  return {
    ...('backgroundColor' in patch
      ? {
          colours: { ...((props.colours ?? {}) as object), background: patch.backgroundColor },
          ...('background' in props ? { background: '' } : {}),
        }
      : {}),
    ...('backgroundImage' in patch ? { backgroundImage: patch.backgroundImage } : {}),
    ...('overlayOpacity' in patch ? { overlay: patch.overlayOpacity } : {}),
  }
}

/** One side's padding for every screen size: a single saved number is the same on all three. */
export function perScreen(value: unknown): { mobile: number; tablet: number; desktop: number } {
  if (typeof value !== 'object' || value === null) {
    const n = typeof value === 'number' ? value : 0
    return { mobile: n, tablet: n, desktop: n }
  }
  const saved = value as { mobile?: number; tablet?: number; desktop?: number }
  const mobile = saved.mobile ?? 0
  const tablet = saved.tablet ?? mobile
  return { mobile, tablet, desktop: saved.desktop ?? tablet }
}
