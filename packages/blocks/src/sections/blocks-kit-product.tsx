import { KitProductLink, KitProductPicture } from '@commerce/blocks/parts'
import type { ComponentConfig } from '@puckeditor/core'
import KitProduct, {
  type ChosenProduct,
  type KitProductProps,
} from '../components/blocks-kit/kit-product'
import type { KitProductLinkProps } from '../components/blocks-kit/kit-product-link'
import type { KitProductPictureProps } from '../components/blocks-kit/kit-product-picture'
import { blocksKitContent as copy } from '../data/blocks-kit'
import { C, kf, kitBlock, L, segments, text, yesNo } from './blocks-kit-fields'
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

    KitProductPicture: kitBlock(
      'KitProductPicture',
      {
        ratio: L(
          segments(kf.ratio, [
            ['square', kf.square],
            ['portrait', kf.portrait],
            ['wide', kf.wide],
          ]),
        ),
        ground: L(yesNo(kf.ground)),
        second: C(yesNo(kf.second)),
      },
      { ratio: 'square', ground: true, second: true },
      (p) => <KitProductPicture {...(p as unknown as KitProductPictureProps)} />,
    ),

    KitProductLink: kitBlock(
      'KitProductLink',
      {
        label: C(text(kf.label)),
        variant: C(
          segments(kf.look, [
            ['default', kf.accent],
            ['dark', kf.dark],
            ['line', kf.outlined],
            ['link', kf.text],
            ['raised', kf.raised],
            ['quiet', kf.quiet],
          ]),
        ),
        size: L(
          segments(kf.size, [
            ['default', kf.medium],
            ['large', kf.large],
          ]),
        ),
        caps: L(yesNo(kf.caps)),
        phoneFull: L(yesNo(kf.phoneFull)),
      },
      { label: copy.productLink, variant: 'dark', size: 'default', caps: false, phoneFull: false },
      ({ editing: _editing, ...p }) => (
        <KitProductLink {...(p as unknown as KitProductLinkProps)} />
      ),
    ),
  } satisfies Record<string, ComponentConfig>
}
