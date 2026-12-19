import { ICON_SIZE } from './blocks-commerce-styles'
import { BLOCKS_ICONS } from './blocks-icon-set'

export type IconSize = keyof typeof ICON_SIZE

type BlocksIconProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** A key of `BLOCKS_ICONS`; an unknown one draws nothing. */
  icon: string
  size?: IconSize | undefined
  /** Read out for screen readers; empty: the icon is decoration only. */
  label?: string | undefined
  /** In a round tinted plate, lifted by a soft accent glow. */
  plate?: boolean | undefined
  /** A green dot on the plate's edge, cut out of it as chat apps do. */
  dot?: boolean | undefined
  /** On a smaller round tint of the accent, in the accent colour. */
  disc?: boolean | undefined
  /** In the accent colour. */
  accent?: boolean | undefined
  /** In the quiet text colour. */
  muted?: boolean | undefined
  /** On a small square tile of the text colour's faintest tint. */
  tile?: boolean | undefined
  /** The accent tint of `disc` on a square with round corners. */
  square?: boolean | undefined
}

const DISC =
  'grid size-11 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]'
const PLATE =
  'relative inline-flex size-14 items-center justify-center rounded-full border-[length:var(--border-width,0.0625rem)] border-[color-mix(in_srgb,var(--foreground)_18%,transparent)] bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] shadow-[0_0.75rem_2.5rem_-0.875rem_color-mix(in_oklab,var(--primary)_90%,transparent)]'
const SQUARE =
  'grid size-10 shrink-0 place-items-center rounded-(--radius) bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]'
/** Its corners are a button's, one step smaller. */
const TILE =
  'grid size-[2.125rem] shrink-0 place-items-center rounded-[calc(var(--radius)*0.85)] bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]'
const DOT =
  'absolute right-px bottom-px size-3 rounded-full bg-[#1f9254] shadow-[0_0_0_0.1875rem_var(--background)] motion-safe:animate-pulse'

/**
 * The Blocks theme's Icon: one glyph of the theme's Hugeicons set, in the text colour
 * (`currentColor`), at a small, medium or large size.
 */
export default function BlocksIcon({
  blockId,
  icon,
  size = 'medium',
  label = '',
  plate,
  dot,
  disc,
  accent,
  muted,
  tile,
  square,
}: BlocksIconProps) {
  // Render logic
  const body = Object.hasOwn(BLOCKS_ICONS, icon) ? BLOCKS_ICONS[icon] : undefined

  // Early returns
  if (!body) return null

  const glyph = (
    <svg
      data-block-id={plate || disc || square || tile ? undefined : blockId}
      data-slot="icon"
      viewBox="0 0 24 24"
      fill="none"
      className={`block shrink-0 ${disc || square || accent ? 'text-(--primary)' : muted ? 'text-(--muted-foreground)' : 'text-(--foreground)'} ${plate ? 'size-7' : (ICON_SIZE[size] ?? ICON_SIZE.medium)}`}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      // Our own fixed markup (`blocks-icon-set.ts`), never merchant input.
      // biome-ignore lint/security/noDangerouslySetInnerHtml: static glyph data from the icon set
      dangerouslySetInnerHTML={{ __html: body }}
    />
  )

  return plate ? (
    <span data-block-id={blockId} data-slot="icon-plate" className={PLATE}>
      {glyph}
      {dot ? <span aria-hidden className={DOT} /> : null}
    </span>
  ) : disc || square || tile ? (
    <span
      data-block-id={blockId}
      data-slot={disc ? 'icon-disc' : square ? 'icon-square' : 'icon-tile'}
      className={disc ? DISC : square ? SQUARE : TILE}
    >
      {glyph}
    </span>
  ) : (
    glyph
  )
}
