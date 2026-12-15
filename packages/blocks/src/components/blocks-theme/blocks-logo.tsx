import { blocksThemeContent as copy } from '../../data/blocks-theme'
import { BK } from './blocks-theme-styles'

/** The store's own name and logo (`loadBrand`), what a Logo block falls back to. */
export type BlocksBrand = { name: string; logoUrl: string | null }

export type BlocksLogoProps = {
  id?: string | undefined
  image?: { url?: string | undefined; alt?: string | undefined } | undefined
  /** Width in px. */
  width: number
  resolved?: BlocksBrand | null | undefined
}

/** The logo: the picked image, else the store's logo, else its name in the heading font. */
export default function BlocksLogo({ id, image, width, resolved }: BlocksLogoProps) {
  // Render logic
  const src = image?.url || resolved?.logoUrl || ''
  const name = resolved?.name ?? ''
  const w = `${Number((Math.max(40, Math.min(width || 140, 400)) / 16).toFixed(4))}rem`

  return (
    <a data-block-id={id} href="/" className={`inline-flex self-start no-underline ${BK.focus}`}>
      {src ? (
        <img src={src} alt={image?.alt || name} style={{ width: w }} className="h-auto" />
      ) : (
        <span className={`${BK.heading} text-2xl font-bold tracking-tight uppercase`}>
          {name || copy.labels.BlocksLogo}
        </span>
      )}
    </a>
  )
}
