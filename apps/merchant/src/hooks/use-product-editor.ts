import { usePreventRemove } from 'expo-router'
import { useState } from 'react'
import { Alert } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { withoutSettled } from '@/lib/product-draft'
import {
  EMPTY_DRAFT,
  type PriceField,
  type ProductChanges,
  type ProductDraft,
  productChanges,
  type StockReason,
} from '@/lib/product-edit'
import { variantLabel } from '@/lib/product-words'
import { savedKey, showSuccess } from '@/lib/success'
import type { ProductDetail } from '@/lib/types'
import { useSaveProduct } from './use-save-product'

/**
 * Everything the product page has unsaved: the edits, what they change, the "Save these changes?"
 * sheet, and the question before leaving with something unsaved.
 */
export function useProductEditor(
  product: ProductDetail | null | undefined,
  locationId: string | null,
) {
  const copy = useCopy(productsCopy, productsHi)
  const saving = useSaveProduct()
  const [draft, setDraft] = useState<ProductDraft>(EMPTY_DRAFT)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Stock that got no answer, said on the page itself: the sheet is closed by then. */
  const [notice, setNotice] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  // What was sent, so the sheet keeps its words while the page reads the new values behind it.
  const [sent, setSent] = useState<ProductChanges | null>(null)

  const changes = product ? productChanges(product, draft) : null
  const dirty = (changes?.count ?? 0) > 0

  usePreventRemove(dirty && !leaving, ({ repeat }) => {
    Alert.alert(copy.page.leaveTitle, copy.page.leaveBody, [
      { text: copy.page.stay, style: 'cancel' },
      {
        text: copy.page.leave,
        style: 'destructive',
        onPress: () => {
          setLeaving(true)
          repeat()
        },
      },
    ])
  })

  /** One price typed into every variant. */
  const setPriceForAll = (field: PriceField, text: string) => {
    const all = Object.fromEntries((product?.variants ?? []).map((v) => [v.id, text]))
    setDraft((d) => ({ ...d, [field]: all }))
  }

  const setPrice = (variantId: string, field: PriceField, text: string) =>
    setDraft((d) => ({ ...d, [field]: { ...d[field], [variantId]: text } }))

  const setDelta = (variantId: string, delta: number) =>
    setDraft((d) => ({ ...d, stock: { ...d.stock, [variantId]: delta } }))

  const setLive = (live: boolean) => setDraft((d) => ({ ...d, live }))

  /** The name typed in the name sheet; the saved name again takes the change back out. */
  const setTitle = (title: string) => setDraft((d) => ({ ...d, title: title.trim() }))

  const discard = () => setDraft(EMPTY_DRAFT)

  const ask = () => {
    setError(null)
    setNotice(null)
    setSent(null)
    setOpen(true)
  }

  const save = async (reason: StockReason) => {
    if (!product || !changes) return
    setError(null)
    setSent(changes)
    const result = await saving.save({ productId: product.id, changes, reason, locationId })
    if (!result) return
    setDraft((d) => withoutSettled(d, result.settled))
    if (result.queued) Alert.alert(product.title, copy.sentForApproval)
    if (!result.failed) {
      setOpen(false)
      if (!result.queued) showSuccess(savedKey(changes))
      return
    }
    if (result.unsureStock) {
      const v = product.variants.find((x) => x.id === result.unsureStock)
      const name = (v && variantLabel(v.title)) ?? product.title
      setOpen(false)
      setNotice(fill(copy.page.stockUnsure, { name }))
      return
    }
    setSent(null)
    const why = result.failed.message || copy.noAnswer
    const { title, live, prices, stock } = result.settled
    const someSaved =
      stock.length > 0 ||
      (title && changes.title !== null) ||
      (live && changes.live !== null) ||
      (prices && changes.prices.length > 0)
    setError(someSaved ? fill(copy.page.partlySaved, { reason: why }) : why)
  }

  return {
    draft,
    changes,
    dirty,
    notice,
    setPriceForAll,
    setPrice,
    setDelta,
    setLive,
    setTitle,
    discard,
    busy: saving.busy,
    sheet: {
      open,
      error,
      changes: sent ?? changes,
      ask,
      save,
      close: () => setOpen(false),
    },
  }
}
