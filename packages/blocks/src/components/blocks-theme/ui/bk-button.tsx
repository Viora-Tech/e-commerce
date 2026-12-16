import type { ReactNode } from 'react'
import { linkTarget } from '../../../link'
import { safeHref } from '../../../slot-types'
import { BK, BUTTON } from '../blocks-theme-styles'

type BkButtonProps = {
  variant?:
    | 'default'
    | 'outline'
    | 'link'
    | 'dark'
    | 'line'
    | 'raised'
    | 'quiet'
    | 'clear'
    | 'bar'
    | undefined
  /** A link when set (and safe), else a button. */
  href?: string | undefined
  type?: 'button' | 'submit' | undefined
  disabled?: boolean | undefined
  /** Opens the link in a new tab. */
  newTab?: boolean | undefined
  className?: string | undefined
  children: ReactNode
}

/**
 * shadcn's Button for the storefront: the same three looks (default, outline, link) painted from
 * the Blocks theme's tokens instead of the admin's, so it follows Theme settings.
 */
export default function BkButton({
  variant = 'default',
  href,
  type = 'button',
  disabled,
  newTab,
  className,
  children,
}: BkButtonProps) {
  // Render logic
  const classes = [BUTTON.base, BUTTON[variant] ?? BUTTON.default, BK.focus, className]
    .filter(Boolean)
    .join(' ')
  const link = safeHref(href)

  return link ? (
    <a href={link} className={classes} data-slot="button" {...linkTarget({ newTab })}>
      {children}
    </a>
  ) : (
    <button type={type} disabled={disabled} className={classes} data-slot="button">
      {children}
    </button>
  )
}
