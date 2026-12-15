import { ICON_SIZE } from './blocks-commerce-styles'
import { BLOCKS_ICONS } from './blocks-icon-set'

export type IconSize = keyof typeof ICON_SIZE

type BlocksIconProps = {
  /** A key of `BLOCKS_ICONS`; an unknown one draws nothing. */
  icon: string
  size?: IconSize | undefined
  /** Read out for screen readers; empty: the icon is decoration only. */
  label?: string | undefined
}

/**
 * The Blocks theme's Icon: one glyph of the theme's Hugeicons set, in the text colour
 * (`currentColor`), at a small, medium or large size.
 */
export default function BlocksIcon({ icon, size = 'medium', label = '' }: BlocksIconProps) {
  // Render logic
  const body = Object.hasOwn(BLOCKS_ICONS, icon) ? BLOCKS_ICONS[icon] : undefined

  // Early returns
  if (!body) return null

  return (
    <svg
      data-slot="icon"
      viewBox="0 0 24 24"
      fill="none"
      className={`block shrink-0 text-(--foreground) ${ICON_SIZE[size] ?? ICON_SIZE.medium}`}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      // Our own fixed markup (`blocks-icon-set.ts`), never merchant input.
      // biome-ignore lint/security/noDangerouslySetInnerHtml: static glyph data from the icon set
      dangerouslySetInnerHTML={{ __html: body }}
    />
  )
}
