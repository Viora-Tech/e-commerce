import { asSlot } from '../../slot-types'
import type { CardProduct } from '../../types'
import BlocksCardRoot from './blocks-card-root'
import type { CardLayout, CardRadius, CardRatio } from './blocks-card-scope'
import { CARD_SLOT } from './blocks-card-styles'

export type { CardLayout, CardRadius, CardRatio } from './blocks-card-scope'

type BlocksProductCardProps = {
  id?: string | undefined
  /** The card's blocks (picture, title, price …): a slot render function at render time. */
  content: unknown
  /** Its own chosen product, looked up from its handle; null inside a grid or when not found. */
  product: CardProduct | null
  /** A handle is set: the card shows that product, never the grid cell's. */
  ownProduct: boolean
  editing: boolean
  ratio?: CardRatio | undefined
  radius?: CardRadius | undefined
  layout?: CardLayout | undefined
}

/**
 * The Product card (Shopify Horizon's tree of small blocks): a box whose child blocks (Card
 * image, Card title, Card price, Card rating, Card badge, Card swatches, Quick add, and any Text,
 * Group or Button) read the card's product. Inside a Product grid the same tree repeats for every
 * product; on its own it shows the product it names. Details sit below the picture or over it.
 */
export default function BlocksProductCard({
  id,
  content,
  product,
  ownProduct,
  editing,
  ratio = 'square',
  radius = 'theme',
  layout = 'below',
}: BlocksProductCardProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <BlocksCardRoot
      id={id}
      product={product}
      ownProduct={ownProduct}
      editing={editing}
      ratio={ratio}
      radius={radius}
      layout={layout}
    >
      <Content className={CARD_SLOT[layout] ?? CARD_SLOT.below} minEmptyHeight={64} />
    </BlocksCardRoot>
  )
}
