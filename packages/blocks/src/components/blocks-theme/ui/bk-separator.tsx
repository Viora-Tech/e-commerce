import { SEPARATOR } from '../blocks-theme-styles'

type BkSeparatorProps = {
  variant?: 'solid' | 'dashed' | undefined
  blockId?: string | undefined
}

/** shadcn's Separator for the storefront: a hairline in the theme's border colour and width. */
export default function BkSeparator({ variant = 'solid', blockId }: BkSeparatorProps) {
  // Render logic
  return (
    <hr
      data-slot="separator"
      data-block-id={blockId}
      className={SEPARATOR[variant] ?? SEPARATOR.solid}
    />
  )
}
