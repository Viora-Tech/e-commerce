import { SEPARATOR } from '../blocks-theme-styles'

type BkSeparatorProps = {
  variant?: 'solid' | 'dashed' | undefined
  blockId?: string | undefined
  /** Reaches both edges of the window from inside a page-width section. */
  bleed?: boolean | undefined
}

const BLEED = 'relative left-1/2 w-screen! -translate-x-1/2'

/** shadcn's Separator for the storefront: a hairline in the theme's border colour and width. */
export default function BkSeparator({ variant = 'solid', blockId, bleed }: BkSeparatorProps) {
  // Render logic
  return (
    <hr
      data-slot="separator"
      data-block-id={blockId}
      className={`${SEPARATOR[variant] ?? SEPARATOR.solid}${bleed ? ` ${BLEED}` : ''}`}
    />
  )
}
