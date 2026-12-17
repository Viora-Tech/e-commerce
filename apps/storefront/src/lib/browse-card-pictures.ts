import 'server-only'
import type { BlocksBrowseView } from '@commerce/blocks'
import { picturesWanted } from '@commerce/blocks/card-tree'
import { CARD_PICTURES, listCardProducts } from '@/lib/catalog'
import { storeRead } from '@/lib/store-cache'

/**
 * A listing whose own card slides through more pictures than a card gets: the route reads its
 * products before the template is known, so the extra pictures are added here. Every other listing
 * comes back as it was, without a query.
 */
export async function withCardPictures(
  storeId: string,
  view: BlocksBrowseView | undefined,
  blocks: unknown,
): Promise<BlocksBrowseView | undefined> {
  const wanted = picturesWanted(blocks)
  if (!view || view.products.length === 0 || wanted <= CARD_PICTURES) return view
  const handles = view.products.map((p) => p.handle)
  const full = await storeRead(storeId, `browse-cards|${wanted}p|${handles.join(',')}`, (tx) =>
    listCardProducts(tx, handles.length, undefined, handles, wanted),
  )
  const images = new Map(full.map((p) => [p.handle, p.images]))
  return {
    ...view,
    products: view.products.map((p) => ({ ...p, images: images.get(p.handle) ?? p.images })),
  }
}
