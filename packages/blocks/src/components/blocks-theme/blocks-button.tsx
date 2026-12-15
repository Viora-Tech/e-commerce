import type { ReactNode } from 'react'
import { BUTTON } from './blocks-theme-styles'
import BkButton from './ui/bk-button'

export type BlocksButtonProps = {
  id?: string | undefined
  label: ReactNode
  href: string
  variant: 'default' | 'outline' | 'link' | 'dark' | 'line'
  size?: 'default' | 'large' | undefined
  /** Capitals in the heading font. */
  caps?: boolean | undefined
  /** As wide as its group on a phone. */
  phoneFull?: boolean | undefined
}

/** A button or link button (shadcn's three looks) on the theme's tokens. */
export default function BlocksButton({
  id,
  label,
  href,
  variant,
  size = 'default',
  caps = false,
  phoneFull = false,
}: BlocksButtonProps) {
  // Early returns
  if (!label) return null

  // Render logic
  const extra = [
    size === 'large' ? BUTTON.large : '',
    caps ? BUTTON.caps : '',
    phoneFull ? 'max-md:w-full' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div data-block-id={id} className={phoneFull ? 'flex max-md:w-full' : 'flex'}>
      <BkButton variant={variant} href={href} className={extra || undefined}>
        {label}
      </BkButton>
    </div>
  )
}
