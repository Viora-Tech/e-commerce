import type { ComponentConfig } from '@puckeditor/core'
import KitBrandTile, { type KitBrandTileProps } from '../components/blocks-kit/kit-brand-tile'
import type { ProductLoader } from '../puck-config'
import { C, image, kf, kitBlock, text } from './blocks-kit-fields'
import { collectionPicture } from './blocks-kit-mosaic'
import type { CollectionLoader } from './library'

/** Brand tile: a brand's picture over its name, out of its collection. */
export function blocksKitBrand(loaders: {
  loadProducts?: ProductLoader | undefined
  loadCollections?: CollectionLoader | undefined
}) {
  const pictureOf = collectionPicture(loaders.loadProducts, loaders.loadCollections)
  return {
    KitBrandTile: kitBlock(
      'KitBrandTile',
      {
        collection: C({ ...text(kf.brandCollection), collectionPicker: 'pick' }),
        image: C(image(kf.tilePicture)),
        name: C(text(kf.brandName)),
        link: C(text(kf.tileLink)),
      },
      { collection: '', image: { url: '', alt: '' }, name: '', link: '' },
      (p) => <KitBrandTile {...(p as unknown as KitBrandTileProps)} />,
      {
        resolveData: async ({ props }) => {
          const handle = typeof props.collection === 'string' ? props.collection.trim() : ''
          const [picture, found] = handle
            ? await Promise.all([
                pictureOf(handle),
                loaders.loadCollections?.([handle]).catch(() => []),
              ])
            : [null, []]
          const title = found?.find((c) => c.handle === handle)?.title ?? ''
          const resolved = handle ? { title, picture } : null
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
  } satisfies Record<string, ComponentConfig>
}
