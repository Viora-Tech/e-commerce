import type { ComponentConfig } from '@puckeditor/core'
import KitMosaic, { type KitMosaicProps } from '../components/blocks-kit/kit-mosaic'
import KitTile, { type KitTileProps } from '../components/blocks-kit/kit-tile'
import type { ProductLoader } from '../puck-config'
import { C, image, kf, kitBlock, L, num, segments, text, yesNo } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'
import { videoField } from './framed'
import type { CollectionLoader } from './library'

/** How many of a collection's products are looked through for one with a picture. */
const LOOK = 8

const TILE_DEFAULTS = {
  content: [],
  size: 'small',
  collection: '',
  link: '',
  image: { url: '', alt: '' },
  video: '',
  mobileVideo: '',
  fit: 'cover',
  shade: 'dark',
  bigTitle: true,
  onHover: false,
}

const tile = (size: string) => ({
  type: 'KitTile',
  props: { ...TILE_DEFAULTS, size, content: [] },
})

/** A collection's own picture, else the first of its products that has one. */
export function collectionPicture(
  loadProducts: ProductLoader | undefined,
  loadCollections: CollectionLoader | undefined,
) {
  return async (handle: string): Promise<KitTileProps['resolved']> => {
    try {
      const own = (await loadCollections?.([handle]))?.find((c) => c.handle === handle)?.imageUrl
      if (own) return { url: own, alt: null }
      const products = await loadProducts?.({ collectionHandle: handle, limit: LOOK })
      const picture = products?.find((p) => p.images[0])?.images[0]
      return picture
        ? { url: picture.url, alt: picture.alt, variants: picture.variants ?? null }
        : null
    } catch {
      return null
    }
  }
}

/** Mosaic (a grid of picture tiles of different sizes) and its Tile blocks. */
export function blocksKitMosaic(loaders: {
  loadProducts?: ProductLoader | undefined
  loadCollections?: CollectionLoader | undefined
}) {
  const pictureOf = collectionPicture(loaders.loadProducts, loaders.loadCollections)
  return {
    KitMosaic: kitBlock(
      'KitMosaic',
      {
        content: C({ type: 'slot', label: kf.content, allow: ['KitTile'] }),
        rowHeight: L(num(kf.rowHeight, 120, 800)),
        gap: L(num(kf.gap, 0, 96)),
        // Added later with no default: a mosaic saved before it draws the same.
        black: L(yesNo(kf.blackTiles)),
      },
      {
        content: [tile('tall'), tile('wide'), tile('wide'), tile('tall')],
        rowHeight: 300,
        gap: 16,
      },
      (p) => <KitMosaic {...(p as unknown as KitMosaicProps)} />,
    ),

    KitTile: kitBlock(
      'KitTile',
      {
        content: C({ type: 'slot', label: kf.content, allow: [...BLOCKS_IN_GROUPS] }),
        collection: C(text(kf.tileCollection)),
        link: C(text(kf.tileLink)),
        image: C(image(kf.tilePicture)),
        video: C(videoField(kf.videoUrl, 'file')),
        mobileVideo: C(videoField(kf.mobileVideoUrl, 'file')),
        size: L(
          segments(kf.size, [
            ['small', kf.small],
            ['wide', kf.wide],
            ['tall', kf.tall],
            ['large', kf.large],
          ]),
        ),
        fit: L(
          segments(kf.fit, [
            ['cover', kf.cover],
            ['whole', kf.contain],
          ]),
        ),
        shade: L(
          segments(kf.tileShade, [
            ['dark', kf.dark],
            ['light', kf.light],
            ['none', kf.none],
          ]),
        ),
        bigTitle: L(yesNo(kf.bigTitle)),
        onHover: L(yesNo(kf.onHover)),
      },
      TILE_DEFAULTS,
      (p) => <KitTile {...(p as unknown as KitTileProps)} />,
      {
        resolveData: async ({ props }) => {
          const handle = typeof props.collection === 'string' ? props.collection.trim() : ''
          const own = (props.image as { url?: string } | undefined)?.url
          const resolved = handle && !own ? await pictureOf(handle) : null
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
  } satisfies Record<string, ComponentConfig>
}
