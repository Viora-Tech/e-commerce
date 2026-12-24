/**
 * The Liquid page context as plain JSON, read through the drops (what a theme can read), for the
 * data parity check. The rules, which the Rust side follows too, are in src/pages/data/mod.rs
 * ("Parity JSON"). In short: every drop prints its public fields and getters; a product's
 * `collections` print as handles; a collection prints its products as handles except the page's
 * own `collection`; lazy globals (`linklists`, `blogs`, `pages`, `metaobjects`) print every handle
 * the store has; `all_products` prints as "<lazy>"; an image leaves out `preview_image` (itself).
 * Reads that load data are filled in passes, like a render (`LiquidDataCache.fill`).
 */
import { Drop } from '../../../../packages/core/node_modules/liquidjs'
import { MetafieldsDrop } from '../../../../packages/core/src/theme-import/custom-drops'
import type { LiquidPageContext } from '../../../../packages/core/src/theme-import/index'

type Handles = { menus: string[]; blogs: string[]; pages: string[]; metaobjectTypes: string[] }
type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Own public fields, then getters up the class chain (not Drop's own). */
function fields(d: object): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(d)) out[k] = (d as any)[k]
  let proto = Object.getPrototypeOf(d)
  while (proto && proto !== Drop.prototype && proto !== Object.prototype) {
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
      if (desc.get && !(k in out)) out[k] = (d as any)[k]
    }
    proto = Object.getPrototypeOf(proto)
  }
  return out
}

export async function serializeContext(ctx: LiquidPageContext, handles: Handles): Promise<Json> {
  const cache = ctx.cache
  for (let pass = 0; pass < 16; pass++) {
    const json = once(ctx, handles)
    if (!cache.missing) return json
    await cache.fill()
  }
  throw new Error('context never finished loading')
}

function once(ctx: LiquidPageContext, handles: Handles): Json {
  const cache = ctx.cache

  const metafieldsOf = (type: 'product' | 'collection', id: string | undefined): Json => {
    if (!id || !UUID.test(id)) return {}
    const list = cache.metafields(type, id) ?? []
    const out: Record<string, Record<string, Json>> = {}
    for (const f of list) {
      ;(out[f.namespace] ??= {})[f.key] = null
    }
    return out
  }

  const ser = (v: unknown, opts: { top?: boolean; meta?: boolean } = {}): Json => {
    if (v === undefined || v === null) return null
    if (v instanceof Date) return v.toISOString()
    if (typeof v === 'number') return Number.isFinite(v) ? v : null
    if (typeof v === 'string' || typeof v === 'boolean') return v
    if (Array.isArray(v)) {
      const out: Json[] = []
      for (let i = 0; i < v.length; i++) out.push(ser(v[i], { meta: opts.meta }))
      return out
    }
    if (v instanceof Drop) return drop(v, opts)
    if (typeof v === 'object') {
      const out: Record<string, Json> = {}
      for (const [k, x] of Object.entries(v)) {
        if (x === undefined || typeof x === 'function') continue
        out[k] = ser(x, { meta: opts.meta })
      }
      return out
    }
    return null
  }

  const plain = (d: object, skip: string[] = [], meta = false): Record<string, Json> => {
    const out: Record<string, Json> = {}
    for (const [k, x] of Object.entries(fields(d))) {
      if (skip.includes(k) || x === undefined || typeof x === 'function') continue
      out[k] = ser(x, { meta })
    }
    return out
  }

  const metafieldDrop = (m: any): Json => ({
    namespace: m.namespace,
    key: m.key,
    type: m.type,
    list: m.list,
    value: ser(m.value, { meta: true }),
    printed: ser(m.valueOf(), { meta: true }),
  })

  const drop = (d: Drop, opts: { top?: boolean; meta?: boolean }): Json => {
    const name = d.constructor.name
    const any = d as any
    switch (name) {
      case 'ImageDrop':
        return plain(d, ['preview_image'])
      case 'ProductDrop': {
        if (opts.meta) return { handle: any.handle }
        const data = cache.product(any.handle)
        const out = plain(d, ['collections', 'metafields'])
        out.collections = (any.collections as any[]).map((c) => c.handle)
        out.metafields = productFields(data?.id)
        return out
      }
      case 'CollectionDrop': {
        if (opts.meta) return { handle: any.handle }
        const out = plain(d, ['products', 'metafields'])
        const products = any.products as any[]
        const list: Json[] = []
        for (let i = 0; i < products.length; i++) {
          const p = products[i]
          list.push(opts.top ? ser(p) : (p?.handle ?? null))
        }
        out.products = list
        out.metafields = collectionFields(any.id)
        return out
      }
      case 'VariantDrop':
      case 'PageDrop':
      case 'ArticleDrop':
        return { ...plain(d, ['metafields']), metafields: {} }
      case 'CollectionsDrop':
        return (any.valueOf() as Drop[]).map((c) => drop(c, {}))
      case 'AllProductsDrop':
        return '<lazy>'
      case 'LinklistsDrop':
        return Object.fromEntries(handles.menus.map((h) => [h, ser(any.liquidMethodMissing(h))]))
      case 'BlogsDrop':
        return Object.fromEntries(handles.blogs.map((h) => [h, ser(any.liquidMethodMissing(h))]))
      case 'PagesDrop':
        return Object.fromEntries(handles.pages.map((h) => [h, ser(any.liquidMethodMissing(h))]))
      case 'MetafieldsDrop':
        return {}
      case 'ShopMetafieldsDrop':
        return { judgeme: ser(any.liquidMethodMissing('judgeme')) }
      case 'MetaobjectsDrop':
        return Object.fromEntries(
          handles.metaobjectTypes.map((t) => {
            const type = any.liquidMethodMissing(t)
            return [t, { values: ser(type.values), values_count: type.values_count }]
          }),
        )
      case 'MetaobjectDrop': {
        const entry = (cache.metaobjectType(any.system.type) ?? []).find(
          (e) => e.handle === any.valueOf(),
        )
        const fieldsOut: Record<string, Json> = {}
        for (const f of entry?.fields ?? []) fieldsOut[f.key] = metafieldDrop(any.liquidMethodMissing(f.key))
        return { system: ser(any.system), fields: fieldsOut }
      }
      case 'MetafieldDrop':
        return metafieldDrop(d)
      case 'FontDrop':
      case 'ColorDrop':
      case 'ColorSchemeDrop':
      case 'VideoDrop':
      case 'LinklistDrop':
      case 'LinkDrop':
      case 'BlogDrop':
      case 'SearchDrop':
      case 'GenericFileDrop':
      case 'MoneyValueDrop':
      case 'RatingValueDrop':
      case 'MeasurementValueDrop':
      case 'LinkValueDrop':
        return plain(d, [], opts.meta)
      default:
        throw new Error(`no parity rule for ${name}`)
    }
  }

  /** `product.metafields`: namespace → key → the metafield, for the fields the product has. */
  const productFields = (id: string | undefined) => ownerFields('product', id)
  const collectionFields = (id: string | undefined) => ownerFields('collection', id)
  const ownerFields = (type: 'product' | 'collection', id: string | undefined): Json => {
    const shape = metafieldsOf(type, id) as Record<string, Record<string, Json>>
    if (!id || !UUID.test(id)) return {}
    for (const f of cache.metafields(type, id) ?? []) {
      // Read through the real drops: `metafields.<ns>.<key>`.
      shape[f.namespace]![f.key] = metafieldDrop(metafieldNamed(type, id, f.namespace, f.key))
    }
    return shape
  }
  const metafieldNamed = (type: 'product' | 'collection', id: string, ns: string, key: string) => {
    const owner = new MetafieldsDrop(cache, { type, id }) as any
    return owner.liquidMethodMissing(ns).liquidMethodMissing(key)
  }

  const out: Record<string, Json> = {}
  for (const [k, v] of Object.entries(ctx.globals)) {
    if (k === '_rt') continue
    out[k] = ser(v, { top: k === 'collection' })
  }
  return out
}
