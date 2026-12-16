'use client'

import { type ReactNode, useActionState, useId } from 'react'
import { blocksThemeContent as copy } from '../../data/blocks-theme'
import Icon from '../icon'
import type { NewsletterAction, NewsletterState } from '../sections/newsletter'
import BlocksEmailTopics, { type EmailTopic } from './blocks-email-topics'
import { SIGNUP } from './blocks-signup-styles'
import { BK } from './blocks-theme-styles'
import BkButton from './ui/bk-button'
import BkInput from './ui/bk-input'

export type BlocksEmailSignupProps = {
  id?: string | undefined
  heading: ReactNode
  placeholder: string
  button: ReactNode
  /** An arrow on the button instead of its words (which screen readers still hear). */
  buttonLook?: 'text' | 'arrow' | undefined
  /** What it says once someone signed up; blank keeps the usual line. */
  success?: string | undefined
  /** `pill`: the button inside one large rounded box; `plain` (default): box and button. */
  look?: 'plain' | 'pill' | undefined
  /** What the shopper can ask to hear about, as chips above the box. */
  topics?: EmailTopic[] | undefined
  topicsHeading?: string | undefined
  /** Small print under the box. */
  note?: string | undefined
  /** The storefront's newsletter signup (the same one the Newsletter sections use). */
  action?: NewsletterAction | undefined
}

const idle: NewsletterState = { status: 'idle' }
const noop: NewsletterAction = async () => ({ status: 'error' })

/** An email box and button that sign the shopper up to the store's newsletter. */
export default function BlocksEmailSignup({
  id,
  heading,
  placeholder,
  button,
  buttonLook = 'text',
  success = '',
  look = 'plain',
  topics = [],
  topicsHeading = '',
  note = '',
  action,
}: BlocksEmailSignupProps) {
  // Hooks
  const uid = useId()
  const [state, submit, pending] = useActionState(action ?? noop, idle)

  // Render logic
  const emailId = `${uid}-email`
  const statusId = `${uid}-status`
  const styles = SIGNUP[look] ?? SIGNUP.plain
  const chips = topics.filter((t) => t.label?.trim())

  return (
    <div data-block-id={id} className={styles.root}>
      {heading ? <p className={`${BK.heading} text-sm font-medium`}>{heading}</p> : null}
      {state.status === 'done' ? (
        <p role="status" className={`m-0 text-sm ${BK.muted}`}>
          {success.trim() || copy.signup.thanks}
        </p>
      ) : (
        <form action={submit} className={chips.length > 0 ? 'flex flex-col gap-6' : undefined}>
          {chips.length > 0 ? <BlocksEmailTopics heading={topicsHeading} topics={chips} /> : null}
          <div className={styles.field}>
            <label htmlFor={emailId} className="sr-only">
              {copy.signup.email}
            </label>
            <BkInput
              id={emailId}
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder={placeholder}
              aria-describedby={state.status === 'error' ? statusId : undefined}
              className={styles.input}
            />
            <BkButton
              type="submit"
              variant={look === 'pill' ? 'dark' : 'default'}
              disabled={pending}
              className={styles.button}
            >
              {buttonLook === 'arrow' ? (
                <>
                  <span className="sr-only">{button}</span>
                  <Icon name="arrow-right" size={16} />
                </>
              ) : (
                button
              )}
            </BkButton>
          </div>
        </form>
      )}
      {note ? <p className={SIGNUP.note}>{note}</p> : null}
      {state.status === 'error' ? (
        <p id={statusId} role="alert" className={`m-0 text-xs ${BK.muted}`}>
          {copy.signup.failed}
        </p>
      ) : null}
    </div>
  )
}
