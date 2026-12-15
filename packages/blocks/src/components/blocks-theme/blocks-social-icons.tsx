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
}

const CIRCLE =
  'size-10 items-center justify-center rounded-full border-[length:var(--border-width,0.0625rem)] border-(--border) text-(--foreground) hover:border-(--foreground) hover:bg-(--foreground) hover:text-(--background) motion-safe:transition-colors'

const ICONS: Record<Platform, IconName> = {
  instagram: 'instagram',
  whatsapp: 'whatsapp',
  youtube: 'youtube',
  facebook: 'facebook',
  twitter: 'twitter',
  discord: 'discord',
}

/** The store's social profiles as a row of icons; a link without an address is a plain icon. */
export default function BlocksSocialIcons({ id, links, circles }: BlocksSocialIconsProps) {
  // Render logic
  const shown = (links ?? []).filter((l) => l.platform in ICONS)
  if (shown.length === 0) return null

  return (
    <ul
      data-block-id={id}
      className={`m-0 flex list-none flex-wrap items-center ${circles ? 'gap-2' : 'gap-3'} p-0`}
    >
      {shown.map((l, i) => {
        const href = safeHref(l.url)
        const icon = <Icon name={ICONS[l.platform]} size={circles ? 18 : 20} />
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: links have no id; the editor orders them by position.
          <li key={i} className="flex">
            {href ? (
              <a
                href={href}
                aria-label={copy.socialNames[l.platform]}
                target="_blank"
                rel="noreferrer"
                className={`flex ${circles ? CIRCLE : BK.link} ${BK.focus}`}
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
