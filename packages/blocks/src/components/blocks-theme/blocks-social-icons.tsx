import { blocksThemeContent as copy } from '../../data/blocks-theme'
import { safeHref } from '../../slot-types'
import Icon, { type IconName } from '../icon'
import { BK } from './blocks-theme-styles'

type Platform = keyof typeof copy.socialNames

export type BlocksSocialIconsProps = {
  id?: string | undefined
  links: { platform: Platform; url: string }[]
  /** Each icon in a round outlined button that fills when pointed at. */
  circles?: boolean | undefined
  /** The outlined buttons are rounded squares on the card colour. */
  square?: boolean | undefined
  /** The glyphs' size; without it 20 px (18 in a round button), as first drawn. */
  size?: 'small' | 'bar' | 'large' | undefined
}

const CIRCLE =
  'size-10 items-center justify-center border-[length:var(--border-width,0.0625rem)] border-(--border) text-(--foreground) hover:border-(--foreground) hover:bg-(--foreground) hover:text-(--background) motion-safe:transition-[color,background-color,border-color,translate]'
const ROUND = 'rounded-full'
const SQUARE = 'rounded-(--radius) motion-safe:hover:-translate-y-0.5'

/** Small: a slim bar's, a little faded until pointed at. Large: they fill their buttons. */
const SMALL = 'text-(--foreground) opacity-70 transition-opacity hover:opacity-100'
/** As small, each in a square that is easier to hit. */
const BAR =
  'size-7 items-center justify-center text-(--foreground) opacity-80 transition-opacity hover:opacity-100'

const ICONS: Record<Platform, IconName> = {
  instagram: 'instagram',
  whatsapp: 'whatsapp',
  youtube: 'youtube',
  facebook: 'facebook',
  twitter: 'twitter',
  discord: 'discord',
}

/** The store's social profiles as a row of icons; a link without an address is a plain icon. */
export default function BlocksSocialIcons({
  id,
  links,
  circles,
  square,
  size,
}: BlocksSocialIconsProps) {
  // Render logic
  const shown = (links ?? []).filter((l) => l.platform in ICONS)
  if (shown.length === 0) return null
  const glyph = size === 'small' || size === 'bar' ? 16 : size === 'large' ? 32 : circles ? 18 : 20
  const gap =
    size === 'bar'
      ? 'gap-0.5'
      : size === 'small'
        ? 'gap-4'
        : size === 'large' || !circles
          ? 'gap-3'
          : 'gap-2'
  const look = circles
    ? `${CIRCLE} ${square ? SQUARE : ROUND}`
    : size === 'small'
      ? SMALL
      : size === 'bar'
        ? BAR
        : BK.link

  return (
    <ul data-block-id={id} className={`m-0 flex list-none flex-wrap items-center ${gap} p-0`}>
      {shown.map((l, i) => {
        const href = safeHref(l.url)
        const icon = <Icon name={ICONS[l.platform]} size={glyph} />
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: links have no id; the editor orders them by position.
          <li key={i} className="flex">
            {href ? (
              <a
                href={href}
                aria-label={copy.socialNames[l.platform]}
                target="_blank"
                rel="noreferrer"
                className={`flex ${look} ${BK.focus}`}
              >
                {icon}
              </a>
            ) : (
              <span className={`flex ${BK.muted}`} title={copy.socialNames[l.platform]}>
                {icon}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
