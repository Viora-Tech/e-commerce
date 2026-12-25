/** SOURCE OF TRUTH: browse-abandonment message facts tests (database) — WHAT: the viewed product's title, link and lowest price for the message / WHY: the price subquery once compared each variant's own id and the price was always blank (24 Dec 2026) */
import { createDb, product, store, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { formatMoney } from '@commerce/money'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { browseProductFacts } from './browse'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(() => resetDb(owner))
afterAll(() => Promise.all([owner.$client.end(), app.$client.end()]))

it("gives the product's lowest variant price", async () => {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'W' }).returning()
  const storeId = s?.id as string
  const [pad, mouse] = await owner
    .insert(product)
    .values([
      { storeId, handle: 'pad', title: 'Glasspad', status: 'active' },
      { storeId, handle: 'mouse', title: 'Mouse', status: 'active' },
    ])
    .returning()
  await owner.insert(variant).values([
    { storeId, productId: pad?.id as string, title: 'Black', pricePaise: 399900 },
    { storeId, productId: pad?.id as string, title: 'White', pricePaise: 349900 },
    { storeId, productId: mouse?.id as string, title: 'Red', pricePaise: 99900 },
  ])
  const facts = await withStore(app, storeId, (tx) =>
    browseProductFacts(tx, pad?.id as string, 'https://shop.example/'),
  )
  expect(facts).toEqual({
    product_title: 'Glasspad',
    product_url: 'https://shop.example/products/pad',
    product_price: formatMoney(349900),
  })
})
