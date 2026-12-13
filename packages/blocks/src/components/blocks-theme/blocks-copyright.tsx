import type { BlocksBrand } from './blocks-logo'
import { BK, copyrightText } from './blocks-theme-styles'

export type BlocksCopyrightProps = {
  id?: string | undefined
  /** `{year}` and `{store}` fill in with this year and the store's name. */
  text: string
  resolved?: BlocksBrand | null | undefined
}

/** "© 2026 Store. All rights reserved." in small muted type. */
export default function BlocksCopyright({ id, text, resolved }: BlocksCopyrightProps) {
  // Render logic
  const line = copyrightText(text, new Date().getFullYear(), resolved?.name ?? '')
  if (!line.trim()) return null

  return (
    <p data-block-id={id} className={`m-0 text-xs ${BK.muted}`}>
      {line}
    </p>
  )
}
