'use client'

import { useState } from 'react'
import CheckoutField from '@/components/checkout/checkout-field'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_LINK_DANGER } from '@/lib/account-classes'
import { CK_BUTTON_SECONDARY } from '@/lib/checkout-classes'
import { CLAIM_LINK_MAX_LENGTH, CLAIM_LINKS, claimLink } from '@/lib/claim-file-rules'

type ClaimLinksProps = {
  links: string[]
  disabled: boolean
  onChange: (links: string[]) => void
}

const copy = aftercareContent.claim

/** Links to photos or a video too big to upload: one box to paste into, then the list. */
export default function ClaimLinks({ links, disabled, onChange }: ClaimLinksProps) {
  // Hooks
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handleAdd = () => {
    if (links.length >= CLAIM_LINKS) return setError(copy.linkMax)
    const url = claimLink(text)
    if (!url) return setError(copy.linkBad)
    setError(null)
    setText('')
    if (!links.includes(url)) onChange([...links, url])
  }

  const handleKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Enter in the box adds the link instead of sending the whole claim.
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    handleAdd()
  }

  // Render logic
  const full = links.length >= CLAIM_LINKS

  return (
    <div className="flex flex-col gap-3">
      {links.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-label={copy.links}>
          {links.map((url) => (
            <li key={url} className="flex min-w-0 items-center justify-between gap-3">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="min-w-0 truncate text-[0.875rem] text-ck-ink! underline underline-offset-4"
              >
                {url}
              </a>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(links.filter((x) => x !== url))}
                className={ACCOUNT_LINK_DANGER}
              >
                {copy.remove}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {full ? null : (
        // biome-ignore lint/a11y/noStaticElementInteractions: only catches Enter from the box inside.
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start" onKeyDown={handleKey}>
          <div className="min-w-0 flex-1">
            <CheckoutField
              id="claim-link"
              label={copy.linkLabel}
              hint={copy.linkHint}
              error={error}
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder={copy.linkPlaceholder}
              maxLength={CLAIM_LINK_MAX_LENGTH}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <button
            type="button"
            disabled={disabled || !text.trim()}
            onClick={handleAdd}
            className={`${CK_BUTTON_SECONDARY} shrink-0 sm:mt-[1.71875rem] sm:h-13!`}
          >
            {copy.linkAdd}
          </button>
        </div>
      )}
    </div>
  )
}
