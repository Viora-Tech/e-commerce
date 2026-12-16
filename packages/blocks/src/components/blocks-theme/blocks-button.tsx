import type { ReactNode } from 'react'
import { BUTTON } from './blocks-theme-styles'
import BkButton from './ui/bk-button'

export type BlocksButtonProps = {
  id?: string | undefined
  label: ReactNode
  href: string
  variant: 'default' | 'outline' | 'link' | 'dark' | 'line' | 'raised' | 'quiet' | 'bar' | 'clear'
  size?: 'default' | 'large' | undefined
  /** Capitals in the heading font. */
  caps?: boolean | undefined
  /** As wide as its group on every screen. */
  full?: boolean | undefined
  /** As wide as its group on a phone. */
  phoneFull?: boolean | undefined
  /** A soft light in the accent colour under it. */
  glow?: boolean | undefined
  /** Opens its link in a new tab. */
  newTab?: boolean | undefined
}

/** A button or link button (shadcn's three looks) on the theme's tokens. */
export default function BlocksButton({
  id,
  label,
  href,
  variant,
  size = 'default',
  caps = false,
  full = false,
  phoneFull = false,
  glow = false,
  newTab = false,
}: BlocksButtonProps) {
  // Early returns
  if (!label) return null

  // Render logic
  const extra = [
    size === 'large' ? BUTTON.large : '',
    caps ? BUTTON.caps : '',
    full ? 'w-full' : phoneFull ? 'max-md:w-full' : '',
    glow ? BUTTON.glow : '',
  ]
    .filter(Boolean)
    .join(' ')

  const bar = variant === 'bar'

  return (
    <div
      data-block-id={id}
      className={
        bar
          ? 'flex w-full justify-center'
          : full
            ? 'flex w-full'
            : phoneFull
              ? 'flex max-md:w-full'
              : 'flex'
      }
    >
      <BkButton variant={variant} href={href} newTab={newTab} className={extra || undefined}>
        {label}
        {bar ? (
          <span aria-hidden="true" className={BUTTON.barKey}>
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className="size-4"
              fill="none"
              stroke="currentColor"
            >
              <path
                d="M3 8h10M9 4l4 4-4 4"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        ) : null}
      </BkButton>
    </div>
  )
}
