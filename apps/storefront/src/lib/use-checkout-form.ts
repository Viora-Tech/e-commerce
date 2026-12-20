import { useFormatCart, useMarketPricing } from '@commerce/blocks'
import { isAbroad } from '@commerce/core/checkout-address'
import {
  applyCheckoutText,
  stateForPincode,
  stateMatchesPincode,
} from '@commerce/core/checkout-settings'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'
import { checkoutContent as content } from '@/data/checkout'
import { lenderBlockContent } from '@/data/checkout-lender'
import { noteAddressField, notePinFilled } from '@/lib/address-step-beacon'
import { captureContactAction, checkoutAction } from '@/lib/cart-actions'
import { readCartNote } from '@/lib/cart-note'
import { addressBookHandlers } from '@/lib/checkout-address-book'
import { readDraft, writeDraft } from '@/lib/checkout-draft'
import {
  addressForCountry,
  type CheckoutFormState,
  fullNameOf,
  NEW_ADDRESS,
  phoneForCountry,
  prefillCheckout,
} from '@/lib/checkout-form-state'
import {
  newAddressForm,
  offCod,
  openFromDraft,
  openFromRemembered,
  orderDetails,
} from '@/lib/checkout-opening'
import { openingPayment, rememberEmiFirst } from '@/lib/checkout-pay'
import { contactKeysWith, orderWith } from '@/lib/checkout-phone-state'
import {
  checkoutTotals,
  deliveryBy,
  deliveryLine,
  offeredMethods,
  payView,
  takesUpi,
} from '@/lib/checkout-preview'
import { readRemembered, writeRemembered } from '@/lib/checkout-remember'
import type { CheckoutProblem } from '@/lib/checkout-result'
import { bringIntoView, pressSendCode } from '@/lib/checkout-scroll'
import {
  firstOpenSection,
  type SectionGates,
  sectionDomId,
  sectionsFor,
} from '@/lib/checkout-sections'
import { shownOnPay } from '@/lib/checkout-shown-total'
import { openProblem } from '@/lib/checkout-sold-out'
import { fieldsOnStep, stepMove } from '@/lib/checkout-step-move'
import {
  type CheckoutFieldKey,
  checkoutFieldErrors,
  cleanPincode,
  fieldId,
  fieldOrder,
} from '@/lib/checkout-validation'
import { useCheckoutPhone } from '@/lib/use-checkout-phone'
import { isQuotable, useCheckoutShipping } from '@/lib/use-checkout-shipping'
import { useCheckoutStep } from '@/lib/use-checkout-step'
import { useCheckoutTender } from '@/lib/use-checkout-tender'
import { useLenderVisibility } from '@/lib/use-lender-visibility'
import { usePlaceLookup } from '@/lib/use-place-lookup'
import { useUnavailableMethods } from '@/lib/use-unavailable-methods'
import {
  type ChangeHandler,
  type CheckoutFormInput,
  CONTACT_KEYS,
  GUEST_EMAIL,
  INDIA_ONLY,
  NO_DEPOSIT,
  PLACE_KEYS,
  SAVE_ADDRESS_ID,
  SEND_CODE_ID,
} from './checkout-form-input'
import { applyPendingDiscountCode } from './pending-code'

/** Everything the one-page checkout knows and does; every amount is a preview the server re-prices. */
export function useCheckoutForm(input: CheckoutFormInput) {
  const { cart, discount, settings } = input
  const customer = input.customer ?? null
  const addresses = input.addresses ?? []
  const deposit = input.deposit ?? NO_DEPOSIT
  const emiMinPaise = input.emiMinPaise ?? null
  const signIn = input.signIn ?? GUEST_EMAIL
  const countries = input.countries?.length ? input.countries : INDIA_ONLY
  /** A country the picker offers; anything else (an old draft) is India, or the market's first abroad. */
  const offeredCountry = (code: string | undefined) =>
    code && countries.includes(code)
      ? code
      : countries.includes('IN')
        ? 'IN'
        : (countries[0] ?? 'IN')
  const startCountry = offeredCountry(input.defaultCountry)
  /** Settings → Checkout → Form fields (#154). */
  const splitName = settings.fields.name === 'split'
  const companyShown = settings.fields.company !== 'hidden'
  /** Our checkout words with the store's own wording over them (#158). */
  const copy = applyCheckoutText(content, input.text ?? {})
  const router = useRouter()
  const cartMoney = useFormatCart()
  const pricing = useMarketPricing()

  const { methods, drop: dropUnavailable } = useUnavailableMethods(input.methods, cart)
  const [pending, start] = useTransition()
  const [savingAddress, startSave] = useTransition()
  // `?pay=` (the EMI sheet's plan), or not the way to pay that just failed, when offered.
  const offeredIds = offeredMethods(cart, methods).map((m) => m.id)
  const preset = openingPayment(input.pay, input.returned?.provider, offeredIds)
  const [form, setForm] = useState<CheckoutFormState>(() => ({
    ...prefillCheckout(customer, addresses[0], settings.fields.name, startCountry),
    payment: preset ?? offeredIds[0] ?? 'cod',
  }))
  const [savedId, setSavedId] = useState<string>(addresses[0]?.id ?? NEW_ADDRESS)
  const [business, setBusiness] = useState(false)
  const [error, setError] = useState<CheckoutProblem | null>(null)
  const tender = useCheckoutTender(methods, setForm, customer !== null, input.storeCreditPaise)
  const { giftCards } = tender
  const [touched, setTouched] = useState<Partial<Record<CheckoutFieldKey, true>>>({})
  const [attempted, setAttempted] = useState(false)
  const [expressNote, setExpressNote] = useState<string | null>(null)
  /** Signing in comes first every time, but for a guest back from a payment that did not go through. */
  const [guest, setGuest] = useState(Boolean(input.returned))
  /** The saved address being edited in place, or null. */
  const [editingId, setEditingId] = useState<string | null>(null)
  const [addressError, setAddressError] = useState<string | null>(null)
  /** The tab's saved draft has been read back; until then the gates only know the prefill. */
  const [settled, setSettled] = useState(false)

  // The courier cannot collect cash here: move off cash on delivery to the first online method.
  const ship = useCheckoutShipping(cart, () => setForm((prev) => offCod(prev, methods)))
  const { checking, shipping, rates, rate, rateId, setRateId, unserviceable, checkPincode } = ship

  /** The number first, then a code that fills in the last address; does nothing when off. */
  const phone = useCheckoutPhone({
    setup: customer ? null : (input.phoneCode ?? null),
    nameFormat: settings.fields.name,
    form,
    setForm,
    quote: checkPincode,
    onEmail: () => setGuest(true),
  })

  // Read back this tab's draft, then quote the address the page opened with.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on mount.
  useEffect(() => {
    const stored = readDraft(cart.id)
    // Just signed in with nothing typed yet: the account's own address wins over the empty draft.
    const draft =
      stored && customer && addresses.length > 0 && !stored.form.line1.trim() ? null : stored
    let opened = form
    if (draft) {
      opened = openFromDraft(draft.form, form, {
        email: customer?.email,
        countryCode: offeredCountry(draft.form.countryCode),
        payments: methods.map((m) => m.id),
      })
      // The plan just chosen on the product page beats the way to pay this tab used before.
      if (preset) opened = { ...opened, payment: preset }
      setForm(opened)
      setSavedId(addresses.some((a) => a.id === draft.savedId) ? draft.savedId : NEW_ADDRESS)
      setBusiness(draft.business)
      setRateId(draft.rateId)
    } else if (!customer) {
      // A guest back on the same browser: start from the details they used last time.
      const remembered = readRemembered()
      if (remembered) {
        opened = openFromRemembered(remembered, form, offeredCountry(remembered.countryCode))
        setForm(opened)
      }
    }
    const reopened = phone.open(opened, draft)
    if (reopened !== opened) {
      opened = reopened
      setForm(opened)
    }
    // The Cart drawer's Additional notes: what the shopper typed there starts the order note.
    const cartNote = readCartNote()
    if (cartNote && !opened.note.trim()) {
      opened = { ...opened, note: cartNote }
      setForm(opened)
    }
    if (isQuotable(opened.pincode, opened.countryCode)) {
      checkPincode(opened.pincode, opened.stateCode, opened.countryCode)
    }
    // Razorpay's window opens on card EMI for a card EMI plan (read by the pay page).
    rememberEmiFirst(preset ? input.pay : null, window.sessionStorage)
    setSettled(true)
  }, [])
  useEffect(() => {
    if (!settled) return
    // An address that came with a phone code stays on the server, never in this browser.
    const kept = phone.kept()
    writeDraft(cart.id, { form: kept.form, savedId, business, rateId, guest, phone: kept.draft })
    if (!customer && !kept.leftOut) writeRemembered(kept.form)
  }, [settled, cart.id, savedId, business, rateId, guest, customer, phone.kept])
  // A code applied in the summary can move the cart across a band or make shipping free.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-quote only when the discount changes.
  useEffect(() => {
    if (settled && isQuotable(form.pincode, form.countryCode)) {
      checkPincode(form.pincode, form.stateCode, form.countryCode)
    }
  }, [discount?.amountPaise, discount?.freeShipping])

  const fieldErrors = checkoutFieldErrors(form, {
    emailRequired: settings.email === 'required' || Boolean(customer?.email),
    gstin: business,
    fields: settings.fields,
  })
  const shownErrors = attempted
    ? fieldErrors
    : Object.fromEntries(
        Object.entries(fieldErrors).filter(([k]) => touched[k as CheckoutFieldKey]),
      )
  const abroad = isAbroad(form.countryCode)
  // With the number first, the email belongs to the address step.
  const contactKeys = contactKeysWith(phone.active, CONTACT_KEYS)
  const wrongFields = orderWith(phone.active, fieldOrder(!abroad)).filter((k) => fieldErrors[k])
  const accountRequired = signIn.checkout === 'account_required'
  /** Contact is settled: signed in, past the number, or a guest where the store allows one. */
  const contactReady =
    customer !== null || (phone.active ? phone.passed : !accountRequired && guest)
  const shown = useLenderVisibility(methods, form, cart.subtotalPaise, discount?.amountPaise)
  const totals = checkoutTotals({
    cart,
    methods: shown,
    settings,
    discountPaise: discount?.amountPaise ?? 0,
    shipping,
    rate,
    giftCards,
    picked: form.payment,
    pincode: form.pincode,
    laterPaise: deposit.laterPaise,
    methodRules: input.methodRules,
    abroad,
    storeCreditPaise: tender.spendablePaise,
  })
  const { digitalOnly, offered, payment, coveredByCards, payNowPaise } = totals
  const contactFieldsOk = !wrongFields.some((k) => contactKeys.includes(k))
  const addressFieldsOk = !wrongFields.some((k) => !contactKeys.includes(k) && k !== 'gstin')
  const gates: SectionGates = {
    contact: contactReady && contactFieldsOk ? 'ok' : 'blocked',
    address: contactReady && wrongFields.length === 0 && editingId === null ? 'ok' : 'blocked',
    shipping: ship.gate,
  }
  const sections = sectionsFor(digitalOnly)
  const { step, go, pick, hold } = useCheckoutStep(gates, sections, settled)
  /** Each card's own work, for the tick on its number; Delivery does not wait on Contact. */
  const done = {
    contact: gates.contact === 'ok',
    address: addressFieldsOk && editingId === null,
    shipping: gates.shipping === 'ok',
  }

  const set =
    (k: keyof CheckoutFormState): ChangeHandler =>
    (e) =>
      setForm((prev) => ({ ...prev, [k]: e.target.value }))
  const touch = (k: CheckoutFieldKey) =>
    setTouched((prev) => (prev[k] ? prev : { ...prev, [k]: true }))
  /** Open, scroll to and focus what stops the order: signing in, a wrong field or an open address. */
  const showFirstWrong = (): void => {
    setAttempted(true)
    setError(null)
    const signInFirst = !contactReady
    const first = signInFirst && !fieldErrors.phone ? null : wrongFields[0]
    const target = first
      ? fieldId(first)
      : signInFirst
        ? SEND_CODE_ID
        : editingId
          ? SAVE_ADDRESS_ID
          : null
    const home = signInFirst || (first && contactKeys.includes(first)) ? 'contact' : 'address'
    pick(home)
    if (target) requestAnimationFrame(() => bringIntoView(target))
  }
  const saveContact = () =>
    void captureContactAction({ email: form.email, phone: form.phone, name: fullNameOf(form) })
  /** Past the mobile number, with or without its address: the next step, with the focus on it. */
  const afterPhone = () => {
    setAttempted(false)
    setError(null)
    go('address')
    requestAnimationFrame(() =>
      document.getElementById(sectionDomId('address'))?.focus({ preventScroll: true }),
    )
  }
  const handleContinue = () => {
    if (step === 'contact' && phone.active) {
      if (phone.stage === 'code') {
        phone.confirm(afterPhone)
        return
      }
      if (fieldErrors.phone) {
        showFirstWrong()
        return
      }
      // Saved before the code goes out, so a basket left here can be recovered.
      saveContact()
      phone.next(afterPhone)
      return
    }
    const move = stepMove({ step, sections, done, shipping: gates.shipping })
    if (move.kind === 'pick-shipping') setError(content.errors.pickShipping)
    if (move.kind === 'fix' && (contactReady || !pressSendCode(SEND_CODE_ID))) showFirstWrong()
    if (move.kind !== 'next') return
    setError(null)
    setAttempted(false)
    // Forward is a new history entry, so the phone's Back comes back here (`useCheckoutStep`).
    if (move.to) go(move.to)
  }
  /** Enter while the PIN code is looked up: go on when its city lands (`use-place-lookup.ts`). */
  const lookup = usePlaceLookup(form, () => {
    if (step === 'address') handleContinue()
  })
  /** The address step misses only what the lookup under way fills in. */
  const awaitsPlace =
    step === 'address' &&
    lookup.finding &&
    !addressFieldsOk &&
    wrongFields.every((k) => k === 'city' || k === 'stateCode')
  /** Pay was stopped on a higher total or a sold-out item: read prices, shipping and gift cards again. */
  const refreshTotal = () => {
    router.refresh()
    ship.requote()
    void tender.recheckGiftCards()
  }
  /** Place the order with this way to pay, or point at the first field that needs fixing. */
  const submit = (paymentId: string, orderAgain = false): boolean => {
    if (gates.address !== 'ok') {
      showFirstWrong()
      return false
    }
    // Shipping is part of the price: the order goes with the option picked in Shipping, and
    // waits until there is one (the courier is still quoting, or nothing covers the address).
    if (firstOpenSection(gates, sections) === 'shipping') {
      if (gates.shipping === 'blocked') setError(content.errors.pickShipping)
      pick('shipping')
      requestAnimationFrame(() => bringIntoView(sectionDomId('shipping')))
      return false
    }
    // The only way to pay left is a lender that cannot take this order.
    const block = offered.find((m) => m.id === paymentId)?.blocked
    if (block) {
      setError(lenderBlockContent[block])
      return false
    }
    // The totals on screen are for `payment`; another way to pay at once (Express) has none shown.
    const shownTotal =
      paymentId === payment
        ? shownOnPay({ cart, totals, pricing, payment, problem: error })
        : undefined
    setError(null)
    start(async () => {
      const r = await checkoutAction({
        ...orderDetails(form, { splitName, abroad }),
        payment: paymentId,
        orderAgain,
        ...(shownTotal ? { shownTotal } : {}),
        giftCards: giftCards.map((c) => c.code),
        useStoreCredit: tender.spendablePaise > 0 && !digitalOnly,
        // Only a tick the shopper could see counts (a tab's old draft may still carry one).
        shareOrder: input.orderSharing === true && form.shareOrder === true,
        ...ship.formFields,
      })
      const next = dropUnavailable(r)
      if (next) setForm((prev) => ({ ...prev, payment: next }))
      if (next) pick('payment')
      if (r) setError(r)
      if (r && 'error' in r && (r.newTotal || r.soldOut)) refreshTotal()
    })
    return true
  }

  /** A PIN code whose prefix allows one state fills it in, unless the shopper picked one. */
  const handlePincode = (pincode: string) => {
    if (abroad) {
      // A postcode abroad fills nothing in; its country zone prices it.
      setForm((prev) => ({ ...prev, pincode }))
      checkPincode(pincode, form.stateCode, form.countryCode)
      return
    }
    /* The prefix's one state fills in, unless the shopper picked a state that can be right
       for this PIN code. A state that cannot be (the form's Haryana default, or the last
       address's state, left beside a Jaipur PIN) is always replaced. */
    const clean = cleanPincode(pincode)
    const fits = stateMatchesPincode(clean, form.stateCode)
    const guess = touched.stateCode && fits ? null : stateForPincode(clean)
    const stateCode = guess ?? form.stateCode
    setForm((prev) => ({ ...prev, pincode, stateCode }))
    checkPincode(pincode, stateCode)
  }
  /** Zones can be drawn by state, so a new state re-prices shipping. */
  const handleState = (stateCode: string) => {
    setForm((prev) => ({ ...prev, stateCode }))
    touch('stateCode')
    // Abroad the region is typed: zones there go by country, so nothing re-prices.
    if (!abroad) checkPincode(form.pincode, stateCode)
  }
  /** A new country empties the place fields and quotes again; COD moves to an online method. */
  const handleCountry = (countryCode: string) => {
    const next = addressForCountry(offeredCountry(countryCode))
    const online = methods.find((m) => m.id !== 'cod')?.id
    setForm((prev) => ({
      ...prev,
      ...next,
      phone: phoneForCountry(prev.phone, next.countryCode),
      payment:
        isAbroad(next.countryCode) && prev.payment === 'cod' && online ? online : prev.payment,
    }))
    setTouched((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => !PLACE_KEYS.includes(k))),
    )
    checkPincode(next.pincode, next.stateCode, next.countryCode)
    // Abroad there is no code: the ordinary contact fields take the number with its country code.
    if (phone.active && isAbroad(next.countryCode)) {
      phone.chooseEmail(true)
      pick('contact')
    }
  }
  /** PIN code first: the directory's city and state, still editable; shipping re-quotes for the state. */
  const handlePlace = (place: { city: string; stateCode: string }, pincode: string) => {
    setForm((prev) => ({ ...prev, city: place.city, stateCode: place.stateCode }))
    notePinFilled()
    if (place.stateCode !== form.stateCode) checkPincode(pincode, place.stateCode)
  }
  const handlePickAddress = (id: string) => {
    setSavedId(id)
    setEditingId(null)
    setAddressError(null)
    const picked = addresses.find((a) => a.id === id)
    const blank = prefillCheckout(customer, undefined, settings.fields.name, startCountry)
    const next = picked
      ? prefillCheckout(customer, picked, settings.fields.name)
      : newAddressForm(blank, form, { splitName, country: startCountry })
    setForm((prev) => ({ ...prev, ...next }))
    checkPincode(next.pincode, next.stateCode, next.countryCode)
  }
  /* Leaving a field shows its check; leaving the contact saves it, so a basket left here can be recovered. */
  const handleLeave = (key: CheckoutFieldKey) => {
    touch(key)
    // Checkout drop-off: the last address field left (its name only).
    if (key !== 'email' && key !== 'gstin') noteAddressField(key)
    if (key !== 'email' && key !== 'phone') return
    if (!form.email.includes('@') && form.phone.replace(/\D/g, '').length < 10) return
    saveContact()
  }
  const handleBusiness = (on: boolean) => {
    setBusiness(on)
    // A company name typed in Delivery (#154) stays when the GST box is unticked.
    if (!on) {
      setForm((prev) => ({
        ...prev,
        gstin: '',
        businessName: companyShown ? prev.businessName : '',
      }))
    }
  }
  const handleMarketing = (channel: 'email' | 'whatsapp', on: boolean) =>
    setForm((prev) => ({
      ...prev,
      marketing: { email: false, whatsapp: false, ...prev.marketing, [channel]: on },
    }))
  const handleShareOrder = (on: boolean) => setForm((prev) => ({ ...prev, shareOrder: on }))
  const handleGuest = (on: boolean) => {
    setGuest(on)
    setAttempted(false)
  }
  const { handleEdit, handleCancelAddress, handleSaveAddress, handleDeleteAddress } =
    addressBookHandlers({
      addresses,
      editingId,
      setEditingId,
      savedId,
      form,
      fieldErrors,
      setAttempted,
      setAddressError,
      startSave,
      pickAddress: handlePickAddress,
      refresh: () => router.refresh(),
    })
  const handleLabel = (label: string) => setForm((prev) => ({ ...prev, label }))
  const handlePayment = (id: string) => setForm((prev) => ({ ...prev, payment: id }))
  /* Enter in a field moves on or pays, like the button. One form for the whole checkout. */
  // A code typed but never applied is applied first; the shopper checks the new total (pending-code.ts).
  const applyTypedCode = () =>
    applyPendingDiscountCode((code) => setError(content.errors.discountNotApplied(code)))
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setExpressNote(null)
    if (applyTypedCode()) return
    if (awaitsPlace) {
      lookup.wait()
      return
    }
    if (step !== 'payment') {
      handleContinue()
      return
    }
    submit(payment)
  }
  /*
   * Express UPI: pick the UPI method and pay at once with the shipping option picked in
   * Shipping (the cheapest until the shopper changes it), or point at what is missing.
   */
  const handleExpress = () => {
    const upiMethod = offered.find(takesUpi)
    if (!upiMethod || applyTypedCode()) return
    setForm((prev) => ({ ...prev, payment: upiMethod.id }))
    const placed = submit(upiMethod.id)
    setExpressNote(
      placed
        ? null
        : gates.address === 'ok'
          ? content.express.needShipping
          : content.express.needDetails,
    )
  }
  const shortfall = totals.shortfallPaise
  const updating = checking && !digitalOnly
  // Markets: a way to pay that charges the market's currency says the amount in it on Pay.
  const chargedInMarket = offered.some((m) => m.id === payment && m.abroad)
  const { payNow, emiMonthly, payLabel } = payView(payNowPaise, {
    emiMinPaise,
    emiOffers: input.emiOffers,
    coveredByCards,
    cod: payment === 'cod',
    placeOrder: copy.placeOrder,
    format: chargedInMarket
      ? (paise) => cartMoney.cart(paise, cart.lines, cart.subtotalPaise)
      : undefined,
  })

  return {
    ...input,
    copy,
    customer,
    addresses,
    deposit,
    form,
    savedId,
    business,
    shipping,
    rates,
    rate,
    deliveryApp: { ...ship.app, rateId },
    checking,
    pending,
    updating,
    error: openProblem(error, cart.lines),
    expressNote,
    signIn,
    accountRequired,
    contactReady,
    guest,
    editingId,
    savingAddress,
    addressError,
    giftCards,
    storeCredit: tender.storeCredit,
    shownErrors,
    toFix: attempted && contactReady ? fieldsOnStep(wrongFields, contactKeys, step) : 0,
    /** Pay was pressed before the contact was settled (signed in, or a guest). */
    needsContact: attempted && !contactReady && !phone.active,
    totals,
    payNow,
    payLabel,
    emiMonthly,
    shortfall,
    unserviceable,
    deliveryText: deliveryLine(shipping, checking),
    /** "Thu, 29 Oct": the latest day the picked option arrives, for the PIN code line. */
    deliveryBy: deliveryBy(shipping, rate),
    upi: offered.find(takesUpi) ?? null,
    sections,
    step,
    gates,
    done,
    countries,
    abroad,
    /** "Shipping outside India? Shop on our international store." links here; null: no note. */
    abroadStore: input.abroadStore ?? null,
    /** Enough of the address to quote shipping (six PIN digits, or a postcode that will do). */
    addressQuotable: isQuotable(form.pincode, form.countryCode),
    set,
    handlePincode,
    handleState,
    handleCountry,
    handlePlace,
    handleFinding: lookup.setFinding,
    handlePickAddress,
    handleLeave,
    handleBusiness,
    handleMarketing,
    handleShareOrder,
    handlePayment,
    handlePhone: phone.changeNumber,
    phone,
    afterPhone,
    /** The last order's address as a card, while it passes the form's own checks. */
    lastAddressCard:
      phone.active && phone.card && !wrongFields.some((k) => k !== 'phone' && k !== 'email'),
    handleGuest,
    handleEdit,
    handleCancelAddress,
    handleSaveAddress,
    handleDeleteAddress,
    handleLabel,
    handleRate: setRateId,
    handleSubmit,
    handleOrderAgain: () => submit(payment, true),
    handleStep: go,
    handleStayOnStep: hold,
    handleExpress,
    handleGiftCardApply: tender.handleGiftCardApply,
    handleGiftCardRemove: tender.handleGiftCardRemove,
    handleStoreCredit: tender.handleStoreCredit,
  }
}

export type CheckoutFormModel = ReturnType<typeof useCheckoutForm>
