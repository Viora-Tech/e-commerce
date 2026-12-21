import { uuid } from 'expo'
import { useEffect, useRef, useState } from 'react'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { answerHaptic } from '@/lib/motion'
import {
  addsStock,
  barcodeChanged,
  codeRights,
  goBack,
  goTo,
  hasShopDigits,
  madeItem,
  type NewCode,
  type NewCodeItem,
  type NewCodeKind,
  nextRound,
  noteItem,
  pickItem,
  pickKind,
  pickSerial,
  RECENT,
  type Refused,
  ROUND,
  recentItems,
  refusalOf,
  requestFor,
  roundResult,
  type Sent,
  saveCodeInput,
  settleAt,
  startCode,
  toItem,
  turnedOn,
  withoutSent,
} from '@/lib/new-code'
import { newProduct } from '@/lib/new-product'
import { keptScans, toSend } from '@/lib/serial-scan'
import type { SerialRow } from '@/lib/serial-types'
import { findCode } from './use-add-stock'
import { useCan } from './use-member'
import { useNewRound } from './use-new-round'
import { useOnce } from './use-once'
import { refreshProducts } from './use-products'
import { refreshSerials } from './use-serials'

type Place = { id: string; name: string } | null | undefined

/** What the last save did, for the cards "Saved" and "Added". */
type Result = { units: number; stock: boolean; refused: Refused[] }

/**
 * A code no product has, from "What is it?" to saved (lib/new-code.ts has the steps). `typed` is a
 * code that was typed on Add stock and starts the steps at once.
 */
export function useNewCode(place: Place, typed: string | null) {
  const copy = useCopy(newCodeCopy, newCodeHi)
  const [now, setNow] = useState<NewCode | null>(() =>
    typed ? startCode(typed, hasShopDigits(typed)) : null,
  )
  const [problem, setProblem] = useState<string | null>(null)
  /** Sent, and no answer came: only the same save may go out again. */
  const [unsure, setUnsure] = useState(false)
  /** This step cannot be sent again: it may have been done, or waits for approval. */
  const [stuck, setStuck] = useState(false)
  const [taken, setTaken] = useState<{ serial: string; unit: SerialRow } | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const { busy, run } = useOnce()
  const rights = codeRights(useCan())
  const sent = useRef<Sent | null>(null)
  const begun = useRef(false)

  useEffect(
    () => () => {
      keptScans.clear(ROUND)
      recentItems.clear(RECENT)
    },
    [],
  )

  const move = (next: NewCode) => {
    setProblem(null)
    setStuck(false)
    setNow(next)
  }

  const showTaken = (serial: string, unit: SerialRow) => {
    setTaken({ serial, unit })
    setProblem(null)
    // Two boxes can come back at once; "Scan another" still returns to where the scanning was.
    setNow((n) => (n && n.step !== 'taken' ? goTo(n, 'taken') : n))
  }

  const round = useNewRound({
    item: now?.item ?? null,
    open: now?.step === 'round' && !busy && !unsure,
    onTaken: showTaken,
  })

  const reset = () => {
    sent.current = null
    begun.current = false
    keptScans.clear(ROUND)
    round.cancel()
    round.batch.hush()
    setProblem(null)
    setUnsure(false)
    setStuck(false)
    setTaken(null)
    setResult(null)
  }

  /** The first time a round opens, the code that led here is its first box. */
  const enter = (next: NewCode) => {
    if (next.step === 'round') round.resume()
    if (next.step === 'round' && !begun.current) {
      begun.current = true
      round.first(next.code)
    }
    move(next)
  }

  const note = (item: NewCodeItem) => recentItems.update(RECENT, (list) => noteItem(list, item))

  const words = (err: unknown) =>
    isUnsure(err) ? copy.noAnswer : (errorMessage(err) ?? copy.noAnswer)

  /**
   * After a lost answer only a refusal with a rule behind it settles the save: the same request id
   * would have been answered had it gone in. "Too many requests" or "sign in again" say nothing.
   */
  const stillUnsure = (err: unknown) => isUnsure(err) || (unsure && !refusalOf(err).code)

  const saveCode = () =>
    run(async () => {
      const input = now && place ? saveCodeInput(now, place.id) : null
      if (!now?.item || !input) return
      setProblem(null)
      sent.current = requestFor(sent.current, input, () => uuid.v4())
      try {
        const done = await api.inventory.saveScannedCode({ requestId: sent.current.id, ...input })
        const item = {
          ...now.item,
          barcode: done.barcode,
          onHand: done.onHand ?? now.item.onHand,
        }
        setUnsure(false)
        setResult({ units: input.add?.units ?? 0, stock: !!input.add, refused: [] })
        note(item)
        move(settleAt({ ...now, item }, 'saved'))
        answerHaptic(true)
        refreshProducts().catch(() => undefined)
      } catch (err) {
        if (isQueued(err)) {
          setUnsure(false)
          move(settleAt(now, 'sent'))
          return
        }
        setUnsure(stillUnsure(err))
        if (isUnsure(err)) return
        const why = refusalOf(err)
        if (why.code === 'BARCODE_CHANGED') move(barcodeChanged(now, why.barcode))
        setProblem(
          why.code === 'BARCODE_CHANGED'
            ? copy.replace.changed
            : why.code === 'BARCODE_TAKEN' && why.variantName
              ? fill(copy.stock.taken, { name: why.variantName })
              : words(err),
        )
      }
    })

  const finishRound = () =>
    run(async () => {
      const serials = toSend(keptScans.get(ROUND))
      if (!now?.item || !place || serials.length === 0) return
      setProblem(null)
      round.batch.hush()
      const newStock = addsStock(now)
      const input = { variantId: now.item.variantId, locationId: place.id, serials, newStock }
      sent.current = requestFor(sent.current, input, () => uuid.v4())
      try {
        const done = await api.serials.addWithStock({ requestId: sent.current.id, ...input })
        const { saved, refused } = roundResult(done)
        const item = { ...now.item, onHand: done.onHand ?? now.item.onHand }
        keptScans.update(ROUND, (scans) => withoutSent(scans, serials))
        sent.current = null
        setUnsure(false)
        setResult({ units: saved, stock: newStock, refused })
        note(item)
        move(settleAt({ ...now, item }, 'added'))
        answerHaptic(refused.length === 0)
        refreshSerials().catch(() => undefined)
      } catch (err) {
        if (isQueued(err)) {
          setUnsure(false)
          keptScans.clear(ROUND)
          move(settleAt(now, 'sent'))
          return
        }
        setUnsure(stillUnsure(err))
        answerHaptic(false)
        if (refusalOf(err).code === 'SERIALS_OFF') {
          // Turned off meanwhile: the same question as for a new product, with the scans kept.
          const item = { ...now.item, trackSerials: false }
          note(item)
          move(goTo({ ...now, item }, 'turnOn'))
        } else if (!isUnsure(err)) setProblem(words(err))
      }
    })

  const turnOn = () =>
    run(async () => {
      if (!now?.item) return
      setProblem(null)
      try {
        await api.products.update({ id: now.item.productId, trackSerials: true })
        enter(turnedOn(now))
        refreshSerials().catch(() => undefined)
      } catch (err) {
        setStuck(isQueued(err))
        setProblem(isQueued(err) ? copy.sent.product : words(err))
      }
    })

  const makeProduct = (title: string, price: string, problems: Record<string, string>) =>
    run(async () => {
      if (!now) return
      const barcode = now.kind === 'barcode' ? now.code : undefined
      const made = newProduct(title, price, barcode ? { barcode } : { trackSerials: true })
      if ('problem' in made) {
        setProblem(problems[made.problem] ?? null)
        return
      }
      setProblem(null)
      try {
        const product = await api.products.save(made.input)
        const variant = product?.variants[0]
        if (!product || !variant) {
          setStuck(true)
          setProblem(copy.make.unsure)
          return
        }
        const item: NewCodeItem = {
          variantId: variant.id,
          productId: product.id,
          productTitle: product.title,
          variantTitle: variant.title,
          sku: variant.sku,
          barcode: variant.barcode,
          trackSerials: product.trackSerials,
          trackInventory: variant.trackInventory,
          madeFromOthers: false,
          onHand: 0,
          imageUrl: null,
        }
        note(item)
        enter(madeItem(now, item))
      } catch (err) {
        const lost = !isQueued(err) && isUnsure(err)
        // The new barcode tells whether the product was made after all.
        const found = lost && barcode ? await findCode(barcode).catch(() => []) : []
        if (found[0]) enter(madeItem(now, toItem(found[0])))
        else {
          setStuck(lost || isQueued(err))
          setProblem(isQueued(err) ? copy.sent.product : lost ? copy.make.unsure : words(err))
        }
      }
      refreshProducts().catch(() => undefined)
    })

  /** The serial's own label, asked for after a shop barcode. */
  const readLabel = (serial: string) =>
    run(async () => {
      if (!now) return
      setProblem(null)
      try {
        const [matches, units] = await Promise.all([findCode(serial), api.serials.find({ serial })])
        if (units[0]) showTaken(serial, units[0])
        else if (matches.length > 0) setProblem(fill(copy.label.product, { code: serial }))
        else move(pickSerial(now, serial))
      } catch (err) {
        setProblem(words(err))
      }
    })

  return {
    now,
    problem,
    unsure,
    stuck,
    taken,
    result,
    busy,
    round,
    rights,
    placeName: place?.name ?? '',
    begin: (code: string, shop: boolean) => {
      reset()
      setNow(startCode(code, shop))
    },
    end: () => {
      reset()
      setNow(null)
    },
    back: () => now && enter(goBack(now)),
    pickKind: (kind: NewCodeKind) => now && move(pickKind(now, kind)),
    pickItem: (item: NewCodeItem) => now && enter(pickItem(now, item)),
    toMake: () => now && move(goTo(now, 'make')),
    /** The barcode may be replaced; it is written together with the answer about the stock. */
    toStock: () => now && move({ ...now, step: 'stock' }),
    answer: (change: Partial<Pick<NewCode, 'newStock' | 'units'>>) => {
      if (now) move({ ...now, ...change })
    },
    toRound: () => now && enter(settleAt(now, 'round')),
    /** Its own request, as the last one was answered. */
    scanMore: () => now && move(nextRound(now)),
    changeProduct: () => now && move(goTo(now, 'product')),
    makeProduct,
    turnOn,
    saveCode,
    finishRound,
    readLabel,
    note,
  }
}

export type NewCodeFlow = ReturnType<typeof useNewCode>
