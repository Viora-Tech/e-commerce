import type { ReactNode } from 'react'
import BkButton from './ui/bk-button'

export type BlocksButtonProps = {
  id?: string | undefined
  label: ReactNode
  href: string
  variant: 'default' | 'outline' | 'link'
}

/** A button or link button (shadcn's three looks) on the theme's tokens. */
export default function BlocksButton({ id, label, href, variant }: BlocksButtonProps) {
  // Render logic
  if (!label) return null

  return (
    <div data-block-id={id} className="flex">
      <BkButton variant={variant} href={href}>
        {label}
      </BkButton>
    </div>
  )
}
