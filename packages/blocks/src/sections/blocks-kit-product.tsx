import type { ComponentConfig } from '@puckeditor/core'
import KitProduct, {
  type ChosenProduct,
  type KitProductProps,
} from '../components/blocks-kit/kit-product'
import { C, kf, kitBlock } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS, isEditing, type PuckProp } from './blocks-theme-fields'
import type { SectionMetadata } from './dynamic'

/** A product with everything its page knows (variants, pictures, stock), by handle. */
export type ProductDetailLoader = (handle: string) => Promise<ChosenProduct | null>

/** The kit's Product: one chosen product whose blocks sell it on any page. */
export function blocksKitProduct(load: ProductDetailLoader | undefined) {
  return {
    KitProduct: kitBlock(
      'KitProduct',
      {
        productHandle: C({ type: 'text', label: kf.product }),
        content: C({ type: 'slot', label: kf.content, allow: [...BLOCKS_IN_GROUPS] }),
      },
      { productHandle: '', content: [] },
      () => null,
      {
        // Like `kitBlock`, but with the storefront's Back in stock form (`metadata.NotifyMe`).
        render: ({ puck, ...props }: Record<string, unknown> & { puck?: PuckProp }) => (
          <KitProduct
            {...(props as unknown as KitProductProps)}
            NotifyMe={(puck?.metadata as SectionMetadata | undefined)?.NotifyMe}
            editing={isEditing(puck)}
          />
        ),
        resolveData: async ({ props }) => {
          const handle = typeof props.productHandle === 'string' ? props.productHandle.trim() : ''
          const resolved = handle && load ? await load(handle).catch(() => null) : null
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
  } satisfies Record<string, ComponentConfig>
}
