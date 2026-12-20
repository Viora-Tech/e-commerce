import { orderRef } from '@commerce/core/draft-number'
import { usePreventRemove } from 'expo-router'
import { useState } from 'react'
import { Alert } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { api } from '@/lib/api'
import { useCopy } from '@/lib/copy'
import type { DraftAddress } from '@/lib/draft-address'
import { type Delivery, reprice } from '@/lib/draft-delivery'
import {
  addItem,
  type DraftCustomer,
  type DraftDiscount,
  type DraftForm,
  type DraftItem,
  draftInput,
  EMPTY_FORM,
  formFromDraft,
  fromCustomer,
  setQuantity,
  withContact,
} from '@/lib/draft-form'
import type { DraftDetail } from '@/lib/draft-types'
import type { CustomerDetail } from '@/lib/people-types'
import { useDraftQuote } from './use-draft-quote'
import { useOnce } from './use-once'
import { useSaveDraft } from './use-save-draft'

/**
 * The New order page's state: what is on the draft, what the store says about it, saving it, and
 * the question before leaving with something unsaved. Nothing here makes an order or tells anyone.
 */
export function useDraftOrder(draft: DraftDetail | null) {
  const copy = useCopy(newOrderCopy, newOrderHi)
  const { busy, run } = useOnce()
  const saving = useSaveDraft(draft?.id ?? null)
  const [start] = useState<DraftForm>(() => (draft ? formFromDraft(draft) : EMPTY_FORM))
  const [form, setForm] = useState(start)
  /** The form as the store has it. */
  const [saved, setSaved] = useState(start)
  const [ref, setRef] = useState(draft ? orderRef(draft) : null)
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Waits for someone's approval: sending it again would ask twice. */
  const [queued, setQueued] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const quote = useDraftQuote(form)

  const dirty = form !== saved

  // Helpers
  const change = (next: Partial<DraftForm>, moves = true) => {
    setError(null)
    setForm((f) => ({
      ...f,
      ...next,
      ...(moves && !next.delivery ? { delivery: reprice(f.delivery) } : {}),
    }))
  }
  const changeItems = (next: (items: DraftItem[]) => DraftItem[]) => {
    setError(null)
    setForm((f) => ({ ...f, items: next(f.items), delivery: reprice(f.delivery) }))
  }

  /** The draft's id once it is saved; null when it is not, with the reason on the page. */
  const store = async (): Promise<string | null> => {
    if (queued) return null
    if (!dirty && saving.id) return saving.id
    const sent = form
    setError(null)
    const result = await saving.save(draftInput(sent, quote.delivery))
    if (result.kind === 'saved') {
      setSaved(sent)
      setSavedAt(new Date())
      if (!ref) {
        const made = await api.orders.getDraft({ id: result.id }).catch(() => null)
        if (made) setRef(orderRef(made))
      }
      return result.id
    }
    if (result.kind === 'queued') {
      setQueued(true)
      setSaved(sent)
    }
    setError(
      result.kind === 'refused' ? (result.message ?? copy.failed.save) : copy.failed[result.kind],
    )
    return null
  }

  const save = (then?: (id: string) => void) =>
    run(async () => {
      const id = await store()
      if (id) then?.(id)
    })

  usePreventRemove((dirty || busy) && !leaving, ({ repeat }) => {
    if (busy) return
    const go = () => {
      setLeaving(true)
      repeat()
    }
    Alert.alert(copy.leave.title, copy.leave.body, [
      { text: copy.leave.save, onPress: () => void save(go) },
      { text: copy.leave.discard, style: 'destructive', onPress: go },
      { text: copy.leave.stay, style: 'cancel' },
    ])
  })

  return {
    form,
    quote,
    id: saving.id,
    ref,
    savedAt,
    dirty,
    busy,
    queued,
    error,
    save,
    addItem: (item: DraftItem) => changeItems((items) => addItem(items, item)),
    setQuantity: (key: string, quantity: number) =>
      changeItems((items) => setQuantity(items, key, quantity)),
    /** Somebody from the customers list, with their address. */
    pickCustomer: (c: CustomerDetail) => change(fromCustomer(c)),
    /** The contact on this order, or somebody who is not a saved customer. */
    setContact: (customer: DraftCustomer) => {
      setError(null)
      setForm((f) => withContact(f, customer))
    },
    setAddress: (address: DraftAddress) => change({ address }),
    setDiscount: (discount: DraftDiscount) => change({ discount }),
    setDelivery: (delivery: Delivery) => change({ delivery }, false),
    /** The draft was deleted: nothing is left to save. */
    forget: () => setLeaving(true),
  }
}

export type DraftOrder = ReturnType<typeof useDraftOrder>
