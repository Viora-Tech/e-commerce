import { SEARCH_PANEL } from './blocks-header-styles'
import BlocksMiniPrice from './blocks-mini-price'
import type { MiniProduct } from './collection-preview'

type BlocksMiniRowProps = { product: MiniProduct }

/** One product in the search panel's lists: small picture, brand, name and price. */
export default function BlocksMiniRow({ product }: BlocksMiniRowProps) {
  // Render logic
  return (
    <li>
      <a href={`/products/${encodeURIComponent(product.handle)}`} className={SEARCH_PANEL.row}>
        <span className={SEARCH_PANEL.thumb}>
          {product.image ? (
            <img src={product.image.url} alt={product.image.alt ?? ''} loading="lazy" />
          ) : null}
        </span>
        <span className="flex min-w-0 flex-col">
          {product.vendor ? <span className={SEARCH_PANEL.vendor}>{product.vendor}</span> : null}
          <span data-title="" className="truncate text-sm font-medium">
            {product.title}
          </span>
          <BlocksMiniPrice price={product.pricePaise} was={product.mrpPaise} />
        </span>
      </a>
    </li>
  )
}
