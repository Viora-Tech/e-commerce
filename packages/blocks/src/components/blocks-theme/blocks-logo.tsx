import type { CSSProperties } from 'react'
import { blocksThemeContent as copy } from '../../data/blocks-theme'
import { BK } from './blocks-theme-styles'

/** The store's own name and logo (`loadBrand`), what a Logo block falls back to. */
export type BlocksBrand = {
  name: string
  logoUrl: string | null
  /** The theme's logo for dark pages, while dark mode is on. */
  logoDarkUrl?: string | null | undefined
}

export type BlocksLogoProps = {
  id?: string | undefined
  image?: { url?: string | undefined; alt?: string | undefined } | undefined
  /** Width in px. */
  width: number
  /** Height in px: the logo is fitted inside the box, whose place is kept while it loads. */
  height?: number | undefined
  /** Width on a phone in px; the height follows. */
  phoneWidth?: number | undefined
  /** Drawn instead in dark mode. */
  darkImage?: { url?: string | undefined } | undefined
  resolved?: BlocksBrand | null | undefined
}

const rem = (px: number) => `${Number((px / 16).toFixed(4))}rem`
/** A box of the set size, the phone's first; the picture is fitted inside it. */
const BOXED =
  'h-(--logo-h) w-(--logo-w) max-w-none object-contain md:h-(--logo-h-md) md:w-(--logo-w-md)'
const ON_DARK =
  'hidden! [:root[data-theme=dark]_&]:block! [@media(prefers-color-scheme:dark){:root:not([data-theme])_&}]:block!'
const ON_LIGHT =
  '[:root[data-theme=dark]_&]:hidden! [@media(prefers-color-scheme:dark){:root:not([data-theme])_&}]:hidden!'

/** The logo: the picked image, else the store's logo, else its name in the heading font. */
export default function BlocksLogo({
  id,
  image,
  width,
  height,
  phoneWidth,
  darkImage,
  resolved,
}: BlocksLogoProps) {
  // Render logic
  const src = image?.url || resolved?.logoUrl || ''
  const name = resolved?.name ?? ''
  const wide = Math.max(40, Math.min(width || 140, 400))
  const small = phoneWidth ? Math.max(40, Math.min(phoneWidth, 400)) : wide
  const boxed = Boolean(height || phoneWidth)
  const style = (
    boxed
      ? {
          '--logo-w': rem(small),
          '--logo-w-md': rem(wide),
          '--logo-h': height ? rem((height * small) / wide) : 'auto',
          '--logo-h-md': height ? rem(height) : 'auto',
        }
      : { width: rem(wide) }
  ) as CSSProperties
  const look = boxed ? BOXED : 'h-auto'
  // The theme's dark logo stands in only where its main logo does, never beside a picked image.
  const dark = darkImage?.url || (image?.url ? '' : resolved?.logoDarkUrl) || ''

  return (
    <a
      data-block-id={id}
      href="/"
      aria-label={boxed ? name || undefined : undefined}
      className={`inline-flex self-start no-underline ${BK.focus}`}
    >
      {src ? (
        <>
          <img
            src={src}
            alt={image?.alt || name}
            style={style}
            className={`${look}${dark ? ` ${ON_LIGHT}` : ''}`}
          />
          {dark ? (
            <img src={dark} alt="" loading="lazy" style={style} className={`${look} ${ON_DARK}`} />
          ) : null}
        </>
      ) : (
        <span className={`${BK.heading} text-2xl font-bold tracking-tight uppercase`}>
          {name || copy.labels.BlocksLogo}
        </span>
      )}
    </a>
  )
}
