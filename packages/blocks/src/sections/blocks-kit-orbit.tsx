import type { ComponentConfig } from '@puckeditor/core'
import KitHeadline, { type KitHeadlineProps } from '../components/blocks-kit/kit-headline'
import KitOrbit, { type KitOrbitProps } from '../components/blocks-kit/kit-orbit'
import KitOrbitItem, { type KitOrbitItemProps } from '../components/blocks-kit/kit-orbit-item'
import { blocksKitContent as copy } from '../data/blocks-kit'
import type { ProductLoader } from '../puck-config'
import type { CardProduct } from '../types'
import { C, kf, kitBlock, L, num, segments, text } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'
import type { SingleProductLoader } from './library'

/** How many of a collection's products one place chooses from. */
const CHOICE = 40
const DAY_MS = 86_400_000

const ITEM_DEFAULTS = { collection: 'all', productHandle: '', picks: 'daily' }
const item = { type: 'KitOrbitItem', props: { ...ITEM_DEFAULTS } }

const textSum = (value: string) =>
  [...value].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7)

/**
 * The product a place shows out of the in stock ones that have a picture: the first, or another
 * each day. Places with the same collection start apart by their own id, so they rarely match.
 */
export function orbitProduct(
  products: CardProduct[],
  picks: unknown,
  id: string,
  now: number,
): CardProduct | null {
  const ready = products.filter((p) => p.available > 0 && p.images[0])
  if (picks === 'first') return ready[0] ?? null
  return ready[(Math.floor(now / DAY_MS) + textSum(id)) % ready.length] ?? null
}

/** Orbit (products circling a middle), its products, and the Headline with a marked word. */
export function blocksKitOrbit(loaders: {
  loadProducts?: ProductLoader | undefined
  loadProduct?: SingleProductLoader | undefined
}) {
  const find = async (props: Record<string, unknown>) => {
    const handle = String(props.productHandle ?? '').trim()
    const collectionHandle = String(props.collection ?? '').trim() || 'all'
    try {
      if (handle) return (await loaders.loadProduct?.(handle)) ?? null
      const products = (await loaders.loadProducts?.({ collectionHandle, limit: CHOICE })) ?? []
      return orbitProduct(products, props.picks, String(props.id ?? ''), Date.now())
    } catch {
      return null
    }
  }
  return {
    KitOrbit: kitBlock(
      'KitOrbit',
      {
        content: C({
          type: 'slot',
          label: kf.content,
          allow: ['KitOrbitItem', ...BLOCKS_IN_GROUPS],
        }),
        seconds: L(num(kf.orbitSeconds, 10, 600)),
      },
      { content: [item, item, item, item, item, item], seconds: 60 },
      (p) => <KitOrbit {...(p as unknown as KitOrbitProps)} />,
    ),

    KitOrbitItem: kitBlock(
      'KitOrbitItem',
      {
        collection: C(text(kf.orbitCollection)),
        picks: C(
          segments(kf.picks, [
            ['daily', kf.picksDaily],
            ['first', kf.picksFirst],
          ]),
        ),
        productHandle: C({ type: 'text', label: kf.orbitProduct }),
      },
      ITEM_DEFAULTS,
      (p) => <KitOrbitItem {...(p as unknown as KitOrbitItemProps)} />,
      {
        resolveData: async ({ props }) => ({
          props: { ...props, resolved: await find(props) },
          readOnly: { resolved: true },
        }),
      },
    ),

    KitHeadline: kitBlock(
      'KitHeadline',
      {
        text: C(text(kf.headline)),
        words: C(text(kf.words)),
        size: L(
          segments(kf.size, [
            ['big', kf.big],
            ['medium', kf.medium],
          ]),
        ),
      },
      { text: copy.headline.text, words: copy.headline.words, size: 'big' },
      (p) => <KitHeadline {...(p as unknown as KitHeadlineProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
