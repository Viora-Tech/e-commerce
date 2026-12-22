import type { ProductDraft } from './product-edit'

/** Parts of a save the server has answered for (or that must not be sent again by themselves). */
export type Settled = { title: boolean; live: boolean; prices: boolean; stock: string[] }

/** Takes the parts the server has answered for out of the draft, so a retry sends only the rest. */
export function withoutSettled(draft: ProductDraft, done: Settled): ProductDraft {
  const stock = Object.fromEntries(
    Object.entries(draft.stock).filter(([id]) => !done.stock.includes(id)),
  )
  return {
    ...(done.title || draft.title === undefined ? {} : { title: draft.title }),
    ...(done.live || draft.live === undefined ? {} : { live: draft.live }),
    price: done.prices ? {} : draft.price,
    mrp: done.prices ? {} : draft.mrp,
    stock,
  }
}
