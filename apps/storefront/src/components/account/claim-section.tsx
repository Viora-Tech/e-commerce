import type { ReactNode } from 'react'
import { ACCOUNT_CARD, ACCOUNT_CARD_INVALID, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import AccountError from './account-error'

type ClaimSectionProps = {
  /** The card's id: "Send claim" scrolls to it when it is still empty. */
  id: string
  title: string
  /** What is still missing here, after "Send claim"; the card turns red with it. */
  error?: string | null | undefined
  /** Red without a line of its own: a field inside says what it needs. */
  invalid?: boolean
  /** A group of radios reads its title as a legend. */
  group?: boolean
  children: ReactNode
}

/** One card of the warranty claim form, with the line that says what it still needs. */
export default function ClaimSection({
  id,
  title,
  error = null,
  invalid = false,
  group = false,
  children,
}: ClaimSectionProps) {
  // Early returns
  const className = `${ACCOUNT_CARD} scroll-mt-6 ${error || invalid ? ACCOUNT_CARD_INVALID : ''}`
  const alert = <AccountError id={`${id}-error`} message={error} />

  if (group) {
    return (
      <fieldset id={id} className={className} aria-describedby={error ? `${id}-error` : undefined}>
        <legend className="sr-only">{title}</legend>
        <p className={ACCOUNT_CARD_TITLE} aria-hidden="true">
          {title}
        </p>
        {children}
        {alert}
      </fieldset>
    )
  }

  // Render logic
  return (
    <section id={id} className={className} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={ACCOUNT_CARD_TITLE}>
        {title}
      </h2>
      {children}
      {alert}
    </section>
  )
}
