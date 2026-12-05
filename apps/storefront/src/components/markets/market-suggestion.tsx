'use client'

import { Icon } from '@commerce/blocks'
import { usePathname } from 'next/navigation'
import {
  type FormEvent,
  type MouseEvent,
  type SyntheticEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { currencySymbol, flagEmoji, marketSuggestionCopy, regionName } from '@/lib/market-labels'
import { isSuggestionFreePath, type MarketSuggestion as Suggestion } from '@/lib/market-suggestion'

/** The country selector's own action: saves the choice and goes back to the page in that market. */
const SWITCH_ACTION = '/theme-actions/localization'

const here = () => window.location.pathname + window.location.search

/**
 * "Shopping from the United States? Continue to United States store ($)": a centred pop-up over
 * a dimmed page offering the market of the visitor's country when the page shows another one.
 * Asked for after the page loads (`/theme-actions/market-suggestion`), so cached pages stay the
 * same for every visitor; it never redirects by itself. "Continue" posts the country selector's
 * form (same page, new market); "Stay", the close button, Escape and a click outside save the
 * market shown, so it is not offered again. Not in frames (theme editor, thumbnails) and never on
 * checkout or account pages.
 */
export default function MarketSuggestion() {
  // Hooks
  const pathname = usePathname()
  const headingId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const continueRef = useRef<HTMLButtonElement>(null)
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null)
  const [closed, setClosed] = useState(false)

  useEffect(() => {
    if (window.self !== window.top) return
    const query = new URLSearchParams({ path: window.location.pathname })
    // Local testing without Cloudflare: `?visitor_country=AE` (the route honours it outside production).
    const fake = new URLSearchParams(window.location.search).get('visitor_country')
    if (fake) query.set('country', fake)
    const controller = new AbortController()
    fetch(`/theme-actions/market-suggestion?${query}`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { suggestion?: Suggestion | null } | null) => {
        setSuggestion(body?.suggestion ?? null)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])
  // The dialog is drawn only while it is offered: open it as a modal and focus "Continue".
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run whenever the dialog may have appeared.
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    continueRef.current?.focus()
  }, [suggestion, closed, pathname])

  // Event handlers
  const handleSwitch = (event: FormEvent<HTMLFormElement>) => {
    const field = event.currentTarget.elements.namedItem('return_to')
    if (field instanceof HTMLInputElement) field.value = here()
  }
  const handleStay = () => {
    setClosed(true)
    if (!suggestion) return
    const body = new FormData()
    body.set('country_code', suggestion.current.country)
    body.set('language_code', suggestion.current.language)
    body.set('return_to', here())
    // The answer is a redirect back here; only its cookie (the saved choice) matters.
    fetch(SWITCH_ACTION, { method: 'POST', body, redirect: 'manual', keepalive: true }).catch(
      () => {},
    )
  }
  // Escape: the same as "Stay".
  const handleCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault()
    handleStay()
  }
  // A click on the dimmed page around the panel lands on the dialog itself.
  const handleBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) handleStay()
  }

  // Early returns
  if (!suggestion || closed || isSuggestionFreePath(pathname)) return null

  // Render logic
  const language = suggestion.current.language
  const copy = marketSuggestionCopy(language)
  const country = regionName(suggestion.country, language)
  const store = copy.store(country)
  const stayStore = copy.store(regionName(suggestion.current.country, language))

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes the dialog natively (onCancel)
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby={headingId}
      onCancel={handleCancel}
      onClick={handleBackdrop}
      className="m-auto! w-[min(26rem,calc(100vw-2rem))] max-w-none overflow-visible rounded-lg border border-line bg-surface p-0 text-ink shadow-lg transition-[opacity,scale] duration-200 ease-out [overflow-wrap:anywhere] backdrop:bg-black/50 starting:scale-[0.97] starting:opacity-0 motion-reduce:transition-none"
    >
      <div className="relative flex flex-col items-center gap-4 p-6 text-center">
        <button
          type="button"
          className="absolute top-3 right-3 touch-manipulation p-1 text-muted"
          aria-label={copy.close}
          onClick={handleStay}
        >
          <Icon name="close" size={18} />
        </button>
        <span aria-hidden="true" className="text-[2.5rem] leading-none">
          {flagEmoji(suggestion.country)}
        </span>
        <div className="flex flex-col gap-1">
          <h2 id={headingId} className="text-lg font-semibold">
            {copy.question(country)}
          </h2>
          <p className="text-sm text-muted">{copy.body(suggestion.currency)}</p>
        </div>
        <form
          method="post"
          action={SWITCH_ACTION}
          onSubmit={handleSwitch}
          className="flex w-full flex-col items-center gap-2"
        >
          <input type="hidden" name="country_code" defaultValue={suggestion.country} />
          <input type="hidden" name="language_code" defaultValue="" />
          <input type="hidden" name="return_to" defaultValue="/" />
          <button ref={continueRef} type="submit" className="btn btn--primary w-full">
            {copy.switch(store, currencySymbol(suggestion.currency, language))}
          </button>
          <button
            type="button"
            className="min-h-11 touch-manipulation px-2 text-sm text-muted underline underline-offset-4"
            onClick={handleStay}
          >
            {copy.stay(stayStore, currencySymbol(suggestion.current.currency, language))}
          </button>
        </form>
      </div>
    </dialog>
  )
}
