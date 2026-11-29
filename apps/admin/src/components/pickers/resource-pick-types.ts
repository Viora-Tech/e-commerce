/** One row in the Browse picker: a product, collection, customer or segment. */
export type PickItem = {
  id: string
  title: string
  /** Second line under the title (a customer's email). */
  subtitle?: string | undefined
  /** Thumbnail; rows without one show the title's initial (customers, segments) or the image icon. */
  imageUrl?: string | null | undefined
  /** `image` draws ProductThumb (a missing picture shows the image icon); `initial` an avatar. */
  thumb?: 'image' | 'initial' | 'none' | undefined
  /** Right-hand detail: price and stock, a product count. */
  meta?: string | undefined
  /**
   * A product's variants, on a dialog that picks variants (`variants` on the dialog): with more
   * than one, the row expands so single variants can be ticked.
   */
  variants?: PickVariant[] | undefined
}

/** One variant under an expandable product row. */
export type PickVariant = { id: string; title: string; meta?: string | undefined }

export type PickPage = { items: PickItem[]; total: number }

/** One tab of the picker and how it loads its rows, a page at a time. */
export type PickTab = {
  key: string
  label: string
  search: string
  empty: string
  load: (args: { page: number; search: string }) => Promise<PickPage>
}

/**
 * What Done hands back: the tab the picks came from and the picked rows that were seen.
 * `variants`: product id -> the variants ticked, for each product only partly ticked (a product
 * in `ids` not listed there has every variant ticked).
 */
export type PickResult = {
  tab: string
  ids: string[]
  items: PickItem[]
  variants: Record<string, string[]>
}
