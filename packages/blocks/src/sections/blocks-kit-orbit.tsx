import type { ComponentConfig } from '@puckeditor/core'
import KitHeadline, { type KitHeadlineProps } from '../components/blocks-kit/kit-headline'
import KitOrbit, { type KitOrbitProps } from '../components/blocks-kit/kit-orbit'
import KitOrbitItem, { type KitOrbitItemProps } from '../components/blocks-kit/kit-orbit-item'
import { blocksKitContent as copy } from '../data/blocks-kit'
import { blocksThemeContent } from '../data/blocks-theme'
import type { ProductLoader } from '../puck-config'
import type { CardProduct } from '../types'
import { C, kf, kitBlock, L, num, segments, text, yesNo } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'
import type { SingleProductLoader } from './library'

const tf = blocksThemeContent.fields

/** How many of a collection's products one place chooses from. */
const CHOICE = 40
const DAY_MS = 86_400_000

const ITEM_DEFAULTS = { collection: 'all', productHandle: '', picks: 'daily' }
const item = { type: 'KitOrbitItem', props: { ...ITEM_DEFAULTS } }

const textSum = (value: string) =>
  [...value].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7)

/**
 * The product a place shows out of the in stock ones that have a picture: the first, or another
 * each day. A product in `taken` is passed over while the collection has another.
 */
export function orbitProduct(
  products: CardProduct[],
  picks: unknown,
  id: string,
  now: number,
  taken: ReadonlySet<string> = new Set(),
): CardProduct | null {
  const ready = products.filter((p) => p.available > 0 && p.images[0])
  const start = picks === 'first' ? 0 : (Math.floor(now / DAY_MS) + textSum(id)) % ready.length
  const turn = [...ready.slice(start), ...ready.slice(0, start)]
  return turn.find((p) => !taken.has(p.handle)) ?? turn[0] ?? null
}

type Place = { type?: string; props: Record<string, unknown> }
type Found = Map<string, CardProduct | null>

/** Orbit (products circling a middle), its products, and the Headline with a marked word. */
export function blocksKitOrbit(loaders: {
  loadProducts?: ProductLoader | undefined
  loadProduct?: SingleProductLoader | undefined
}) {
  const word = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const one = (handle: string) =>
    Promise.resolve(loaders.loadProduct?.(handle) ?? null).catch(() => null)
  const many = (collectionHandle: string) =>
    Promise.resolve(loaders.loadProducts?.({ collectionHandle, limit: CHOICE }) ?? []).catch(
      () => [],
    )

  /** Every place of one Orbit at once: the named products first, then one more for each place. */
  const findAll = async (places: Place[]): Promise<Found> => {
    const found: Found = new Map()
    const lists = new Map<string, Promise<CardProduct[]>>()
    const open = places.filter((p) => !word(p.props.productHandle))
    for (const p of open) {
      const handle = word(p.props.collection) || 'all'
      if (!lists.has(handle)) lists.set(handle, many(handle))
    }
    const named = places.filter((p) => word(p.props.productHandle))
    const products = await Promise.all(named.map((p) => one(word(p.props.productHandle))))
    named.forEach((p, i) => {
      found.set(String(p.props.id), products[i] ?? null)
    })
    const taken = new Set(products.flatMap((p) => (p ? [p.handle] : [])))
    for (const p of open) {
      const list = (await lists.get(word(p.props.collection) || 'all')) ?? []
      const id = String(p.props.id)
      const product = orbitProduct(list, p.props.picks, id, Date.now(), taken)
      if (product) taken.add(product.handle)
      found.set(id, product)
    }
    return found
  }

  // The places of one Orbit resolve one by one but share this answer, so no two show one product.
  const orbits = new WeakMap<object, { key: string; found: Promise<Found> }>()
  const find = async (props: Record<string, unknown>, parent: Place | null | undefined) => {
    const inOrbit = parent?.props.content
    const id = String(props.id ?? '')
    const places = (Array.isArray(inOrbit) ? (inOrbit as Place[]) : [])
      .filter((p) => p.type === 'KitOrbitItem' && p.props._hidden !== true)
      .map((p) => (p.props.id === id ? { props } : p))
    if (!parent || !places.some((p) => p.props.id === id))
      return (await findAll([{ props }])).get(id) ?? null
    const key = JSON.stringify(
      places.map(({ props: p }) => [p.id, p.collection, p.picks, p.productHandle]),
    )
    const known = orbits.get(parent)
    const answer = known?.key === key ? known : { key, found: findAll(places) }
    orbits.set(parent, answer)
    return (await answer.found).get(id) ?? null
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
        // Added later with no default: an orbit saved before it keeps its one column.
        phoneGrid: L(yesNo(kf.orbitPhoneGrid)),
      },
      { content: [item, item, item, item, item, item], seconds: 60 },
      (p) => <KitOrbit {...(p as unknown as KitOrbitProps)} />,
    ),

    KitOrbitItem: kitBlock(
      'KitOrbitItem',
      {
        collection: C({ ...text(kf.orbitCollection), collectionPicker: true }),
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
        resolveData: async ({ props }, { parent }) => ({
          props: { ...props, resolved: await find(props, parent as Place | null) },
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
        // Added later with no default: a headline saved before it draws the same.
        look: L(
          segments(tf.headingLook, [
            ['tight', tf.tight],
            ['tightLarge', tf.tightLarge],
          ]),
        ),
      },
      { text: copy.headline.text, words: copy.headline.words, size: 'big' },
      (p) => <KitHeadline {...(p as unknown as KitHeadlineProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
