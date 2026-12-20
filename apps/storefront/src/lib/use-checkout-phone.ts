import { normaliseMobile } from '@commerce/core/account-patterns'
import { isAbroad } from '@commerce/core/checkout-address'
import type { NameFormat } from '@commerce/core/checkout-settings'
import { type Dispatch, type SetStateAction, useRef, useState } from 'react'
import type { CheckoutDraft } from './checkout-draft'
import type { CheckoutFormState } from './checkout-form-state'
import {
  forgetCheckoutPhoneAction,
  requestCheckoutCodeAction,
  verifyCheckoutCodeAction,
} from './checkout-phone-actions'
import type { CheckoutPhoneSetup, PhoneCodeAsked, PhoneCodeMethod } from './checkout-phone-result'
import {
  forNewNumber,
  holdsSavedAddress,
  keepInBrowser,
  type PhoneDraft,
  type SavedFields,
  sameMobile,
  savedFields,
  withoutPlace,
  withSaved,
} from './checkout-phone-state'

/** The code field, for its label and for moving the focus to it. */
export const PHONE_CODE_ID = 'checkout-phone-code'

type Input = {
  /** Null: the store has the step off (or cannot send codes), so nothing here does anything. */
  setup: CheckoutPhoneSetup | null
  nameFormat: NameFormat
  form: CheckoutFormState
  setForm: Dispatch<SetStateAction<CheckoutFormState>>
  /** Price delivery for an address that was filled in, or emptied. */
  quote: (pincode: string, stateCode: string) => void
  /** "Use email instead" was chosen: the ordinary contact fields, as a guest. */
  onEmail: () => void
}

/**
 * The checkout's "Your mobile number" step: ask for a code, check it, and fill in the address of
 * the last order for that number. Going on without a code is always there. Nothing here signs
 * the shopper in. The server decides everything; this only holds what is on screen.
 */
export function useCheckoutPhone({ setup, nameFormat, form, setForm, quote, onEmail }: Input) {
  /**
   * Waiting for the server. Plain state, not a transition: React holds every transition's pending
   * flag until all of them end, and the courier quote can take seconds.
   */
  const [busy, setBusy] = useState(false)
  /** "Use email instead": today's contact fields. */
  const [byEmail, setByEmail] = useState(false)
  const [stage, setStage] = useState<'number' | 'code'>('number')
  const [asked, setAsked] = useState<PhoneCodeAsked | null>(null)
  /** When the last code went out, for the 20 seconds before another may. */
  const [askedAt, setAskedAt] = useState(0)
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState<'wrong' | 'locked' | null>(null)
  const [verified, setVerified] = useState(setup?.verified != null)
  const [passed, setPassed] = useState(false)
  const [saved, setSaved] = useState<SavedFields | null>(
    setup?.verified?.saved ? savedFields(setup.verified.saved, nameFormat) : null,
  )
  /** The shopper has had the last order's address offered: what they typed since is kept. */
  const [offered, setOffered] = useState(false)
  /** The address on the form came from the last order (edited or not). */
  const [filled, setFilled] = useState(false)
  /** Show it as a card; off once the shopper edits or changes it. */
  const [card, setCard] = useState(false)
  /** Rises when the shopper moves on, so an answer that comes late changes nothing. */
  const turn = useRef(0)

  const active = setup !== null && !byEmail

  const reset = () => {
    turn.current += 1
    setBusy(false)
    setStage('number')
    setCode('')
    setProblem(null)
  }
  const fill = (s: SavedFields) => {
    setForm((prev) => withSaved(prev, s))
    setOffered(true)
    setFilled(true)
    setCard(true)
    quote(s.pincode, s.stateCode)
  }

  const send = async (method: PhoneCodeMethod) => {
    if (busy) return
    const mine = ++turn.current
    setBusy(true)
    const answer = await requestCheckoutCodeAction(form.phone, method).catch(
      () => ({ kind: 'failed' }) as const,
    )
    if (turn.current !== mine) return
    setBusy(false)
    setStage('code')
    // One is already on its way (or just failed to go): that is still what the screen says.
    if (answer.kind === 'wait' && asked) return
    setAsked(answer)
    setAskedAt(Date.now())
    setCode('')
    setProblem(null)
  }

  /** Past this step. `address`: the last order's, filled in unless the shopper typed their own. */
  const pass = (address: SavedFields | null, onPassed: () => void) => {
    reset()
    setPassed(true)
    if (address) fill(address)
    onPassed()
  }

  const check = async (typed: string, onPassed: () => void) => {
    if (typed.length !== 6 || busy || problem === 'locked') return
    const mine = ++turn.current
    setProblem(null)
    setBusy(true)
    const r = await verifyCheckoutCodeAction(form.phone, typed).catch(
      () => ({ ok: false, reason: 'wrong' }) as const,
    )
    if (turn.current !== mine) return
    setBusy(false)
    if (!r.ok) {
      setProblem(r.reason)
      return
    }
    const next = r.saved ? savedFields(r.saved, nameFormat) : null
    setVerified(true)
    setSaved(next)
    pass(next, onPassed)
  }

  /** The number changed to another one: the check, the address and the email it brought all go. */
  const drop = () => {
    reset()
    setPassed(false)
    setAsked(null)
    if (verified) void forgetCheckoutPhoneAction().catch(() => undefined)
    setVerified(false)
    if (saved && filled) quote('', form.stateCode)
    setSaved(null)
    setOffered(false)
    setFilled(false)
    setCard(false)
  }

  return {
    active,
    setup,
    stage,
    asked,
    askedAt,
    code,
    problem,
    busy,
    passed,
    saved,
    /** Show the last order's address as a card, not as the form. */
    card: card && saved !== null && holdsSavedAddress(form, saved),
    /** What this browser keeps, and what the tab's draft says about this step. */
    kept: () => {
      const { form: kept, leftOut } = keepInBrowser(form, saved)
      const draft: PhoneDraft | undefined = setup ? { passed, byEmail, leftOut } : undefined
      return { form: kept, leftOut, draft }
    },
    /** The form as the page reopens it, with what the server still remembers for this cart. */
    open: (opened: CheckoutFormState, draft: CheckoutDraft | null): CheckoutFormState => {
      if (!setup) return opened
      if (isAbroad(opened.countryCode) || draft?.phone?.byEmail) {
        setByEmail(true)
        onEmail()
        return opened
      }
      const known = setup.verified
      const number = opened.phone || known?.mobile || ''
      const same = known !== null && sameMobile(number, known.mobile)
      const wasPast = draft?.phone?.passed === true && normaliseMobile(number) !== null
      setPassed(wasPast)
      setOffered(wasPast)
      if (!same) {
        setVerified(false)
        setSaved(null)
        return opened
      }
      const here = { ...opened, phone: number }
      if (!saved || !wasPast) return here
      // The draft leaves the last order's email out too: it is asked for again here.
      if (!draft?.phone?.leftOut) return { ...here, email: here.email || saved.email }
      setFilled(true)
      setCard(true)
      return withSaved(here, saved)
    },
    /** A new number in the field. Another mobile drops what the old one brought. */
    changeNumber: (next: string) => {
      const changed = setup !== null && !sameMobile(form.phone, next)
      const gone = saved
      const wasFilled = filled
      if (changed && (busy || passed || verified || asked)) drop()
      setForm((prev) => ({
        ...(changed && gone ? forNewNumber(prev, gone, wasFilled) : prev),
        phone: next,
      }))
    },
    /** Continue on the number: on with a number already checked, else ask for a code. */
    next: (onPassed: () => void) => {
      if (verified) pass(offered ? null : saved, onPassed)
      else if (setup?.methods[0]) void send(setup.methods[0])
    },
    send,
    type: (next: string, onPassed: () => void) => {
      setCode(next)
      if (next.length < 6) setProblem((p) => (p === 'wrong' ? null : p))
      // The sixth digit (typed, pasted or filled in by the phone) checks it.
      if (next.length === 6 && code.length < 6) void check(next, onPassed)
    },
    /** Enter, or the button: check the six digits, or go on when there is no code to check. */
    confirm: (onPassed: () => void) => {
      if (asked?.kind === 'failed' || problem === 'locked') pass(null, onPassed)
      else if (code.length === 6) void check(code, onPassed)
      else document.getElementById(PHONE_CODE_ID)?.focus()
    },
    skip: (onPassed: () => void) => pass(null, onPassed),
    /** Back to the number, to change it. */
    back: reset,
    chooseEmail: (on: boolean) => {
      reset()
      setByEmail(on)
      if (on) onEmail()
    },
    /** The pencil: the last order's address in the form, to correct. */
    edit: () => setCard(false),
    /** Change address: an empty form. */
    change: () => {
      setCard(false)
      setFilled(false)
      setForm(withoutPlace)
      quote('', '')
    },
    /** Back to the last order's address. */
    putBack: () => {
      if (saved) fill(saved)
    },
  }
}

export type CheckoutPhoneModel = ReturnType<typeof useCheckoutPhone>
