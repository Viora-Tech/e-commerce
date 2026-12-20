import 'server-only'
import { contractForToken, contractTimeLabel } from '@commerce/core'
import type { ContractSnapshot, Signature } from '@commerce/core/contracts'
import { inStore } from './store-context'

/** The frozen copy as the page may show it: no id of the store's, nothing beyond the contract. */
export type ContractView = {
  name: string
  storeName: string
  companyName: string
  signerName: string | null
  text: string
  paymentTerms: string
  startsOn: string
  endsOn: string | null
  priceList: { name: string; rows: { name: string; pricePaise: number }[] } | null
  order: {
    ref: string
    rows: { name: string; quantity: number; amountPaise: number }[]
    totalPaise: number
  } | null
  /** Names the copy shown; signing sends it back. */
  shown: string
  signed: { name: string; signature: Signature; at: string } | null
}

const itemName = (i: { title: string; variantTitle: string | null }) =>
  [i.title, i.variantTitle].filter(Boolean).join(' / ')

/** Leaves the store's ids behind, so none reaches the browser. */
export function publicContract(
  s: ContractSnapshot,
  shown: string,
  signed: ContractView['signed'],
): ContractView {
  return {
    name: s.name,
    storeName: s.storeName,
    companyName: s.companyName,
    signerName: s.signerName,
    text: s.text,
    paymentTerms: s.paymentTerms,
    startsOn: s.startsOn,
    endsOn: s.endsOn,
    priceList: s.priceList
      ? {
          name: s.priceList.name,
          rows: s.priceList.prices.map((p) => ({ name: itemName(p), pricePaise: p.pricePaise })),
        }
      : null,
    order: s.draftOrder
      ? {
          ref: s.draftOrder.ref,
          rows: s.draftOrder.lines.map((l) => ({
            name: itemName(l),
            quantity: l.quantity,
            amountPaise: l.quantity * l.unitPricePaise,
          })),
          totalPaise: s.draftOrder.totalPaise,
        }
      : null,
    shown,
    signed,
  }
}

/** What a private link opens, or null for a link that does not work. Reading it notes nothing. */
export function readContract(storeId: string, token: string): Promise<ContractView | null> {
  return inStore(storeId, async (tx) => {
    const ctx = { tx, storeId }
    const found = await contractForToken(ctx, token)
    if (!found) return null
    const { signed } = found
    const at = signed ? await contractTimeLabel(ctx, signed.at) : ''
    return publicContract(
      found.snapshot,
      found.sha256,
      signed ? { name: signed.name, signature: signed.signature, at } : null,
    )
  })
}
