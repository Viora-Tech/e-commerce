import { describe, expect, it } from 'vitest'
import { newCodeHi } from '../src/data/hi/new-code'
import { newCodeCopy } from '../src/data/new-code'
import {
  addsStock,
  barcodeChanged,
  codeLine,
  codeRights,
  goBack,
  goTo,
  hasShopDigits,
  itemStock,
  madeItem,
  type NewCode,
  type NewCodeItem,
  nextRound,
  noteItem,
  pickItem,
  pickKind,
  pickSerial,
  refusalOf,
  requestFor,
  roundResult,
  saveCodeInput,
  scannerWords,
  settleAt,
  startCode,
  stockAnswered,
  turnedOn,
  withoutSent,
} from '../src/lib/new-code'
import { newProduct } from '../src/lib/new-product'
import { addScan } from '../src/lib/serial-scan'

const EAN = '8901234500170'
const ITEM: NewCodeItem = {
  variantId: 'v1',
  productId: 'p1',
  productTitle: 'Beast X Mini',
  variantTitle: 'Black',
  sku: 'BXM-BLK',
  barcode: null,
  trackSerials: true,
  trackInventory: true,
  madeFromOthers: false,
  onHand: 12,
  imageUrl: null,
}
const item = (change: Partial<NewCodeItem> = {}): NewCodeItem => ({ ...ITEM, ...change })
const barcode = (it: NewCodeItem): NewCode =>
  pickItem(pickKind(startCode(EAN, true), 'barcode'), it)
const serial = (it: NewCodeItem): NewCode =>
  pickItem(pickKind(startCode('BXM8K-1', false), 'serial'), it)

describe('a typed code', () => {
  it('is a shop barcode only with the right check digit', () => {
    for (const code of ['4006381333931', '036000291452', '96385074', '10012345678902']) {
      expect(hasShopDigits(code), code).toBe(true)
    }
    for (const code of ['4006381333932', '12345', 'BXM8K-004217', '40063813339310000']) {
      expect(hasShopDigits(code), code).toBe(false)
    }
  })
})

describe('the steps of a barcode', () => {
  it('go from the product to the stock question, with nothing chosen', () => {
    const now = barcode(item())
    expect(now).toMatchObject({ step: 'stock', newStock: null, units: 1 })
    expect(stockAnswered(now)).toBe(false)
    expect(goBack(now).step).toBe('product')
    expect(goBack(goBack(now)).step).toBe('kind')
  })

  it('ask before another barcode is replaced, and not for the same one written shorter', () => {
    expect(barcode(item({ barcode: '8900000000017' })).step).toBe('replace')
    const upc = pickKind(startCode('0036000291452', true), 'barcode')
    expect(pickItem(upc, item({ barcode: '036000291452' })).step).toBe('stock')
  })

  it('send the code, and units only for new stock', () => {
    const now = barcode(item({ barcode: 'OLD' }))
    const base = { variantId: 'v1', code: EAN, expectedBarcode: 'OLD' }
    expect(saveCodeInput({ ...now, newStock: false, units: 5 }, 'loc')).toEqual(base)
    expect(saveCodeInput({ ...now, newStock: true, units: 5 }, 'loc')).toEqual({
      ...base,
      add: { locationId: 'loc', units: 5 },
    })
    expect(stockAnswered({ ...now, newStock: true, units: 0 })).toBe(false)
    expect(stockAnswered({ ...now, newStock: true, units: 10_000 })).toBe(false)
  })

  it('never add stock where it is not counted, or follows other items', () => {
    for (const it of [item({ trackInventory: false }), item({ madeFromOthers: true })]) {
      const now = { ...barcode(it), newStock: true, units: 5 }
      expect(addsStock(now)).toBe(false)
      expect(stockAnswered({ ...now, newStock: null })).toBe(true)
      expect(saveCodeInput(now, 'loc')).not.toHaveProperty('add')
    }
  })

  it('ask again when someone else changed the barcode, and keep the answer', () => {
    const now = { ...barcode(item()), newStock: true, units: 5 }
    const again = barcodeChanged(now, 'THEIRS')
    expect(again).toMatchObject({ step: 'replace', newStock: true, units: 5 })
    expect(again.item?.barcode).toBe('THEIRS')
    expect(barcodeChanged(now, null).step).toBe('stock')
  })
})

describe('the steps of a serial', () => {
  it('ask for the serial label when the code is a shop barcode', () => {
    const now = pickKind(startCode(EAN, true), 'serial')
    expect(now.step).toBe('label')
    expect(pickSerial(now, 'BXM8K-1')).toMatchObject({
      step: 'product',
      code: 'BXM8K-1',
      shop: false,
    })
  })

  it('offer to turn serial numbers on first, then ask about the stock', () => {
    const now = serial(item({ trackSerials: false }))
    expect(now.step).toBe('turnOn')
    const on = turnedOn(now)
    expect(on).toMatchObject({ step: 'stock', item: { trackSerials: true } })
    expect(goBack(on).step).toBe('product')
  })

  it('ask about the stock once a round: another product goes straight on', () => {
    const round = settleAt({ ...serial(item()), newStock: true }, 'round')
    const other = pickItem(goTo(round, 'product'), item({ variantId: 'v2' }))
    expect(other).toMatchObject({ step: 'round', newStock: true, trail: [] })
    expect(pickItem(goTo(round, 'product'), item({ trackInventory: false })).step).toBe('stock')
    expect(pickItem(goTo(round, 'product'), item({ madeFromOthers: true })).step).toBe('stock')
  })

  it('return to the open round when serial numbers were turned off meanwhile', () => {
    const round = settleAt({ ...serial(item()), newStock: true }, 'round')
    const off = goTo({ ...round, item: item({ trackSerials: false }) }, 'turnOn')
    expect(goBack(off).step).toBe('round')
    expect(turnedOn(off)).toMatchObject({ step: 'round', item: { trackSerials: true } })
  })

  it('go back past the form once the product is made', () => {
    const form = goTo(pickKind(startCode('S-1', false), 'serial'), 'make')
    expect(goBack(madeItem(form, item())).step).toBe('product')
  })
})

describe('a round after the first', () => {
  const round = settleAt({ ...serial(item()), newStock: true }, 'round')

  it('asks about the stock again with nothing chosen, on the same product', () => {
    const next = nextRound(settleAt(round, 'added'))
    expect(next).toMatchObject({ step: 'stock', newStock: null, trail: [], item: ITEM })
    expect(stockAnswered(next)).toBe(false)
    expect(codeLine(next, newCodeCopy)).toBeUndefined()
    expect(codeLine(round, newCodeCopy)).toBe('Serial BXM8K-1')
  })
})

describe('what a member may save', () => {
  const rights = (...has: string[]) => codeRights((permission) => has.includes(permission))
  const reads = ['products.read', 'inventory.read']

  it('is a barcode with product rights, a serial with stock rights', () => {
    expect(rights(...reads, 'inventory.write')).toEqual({ products: false, stock: true })
    expect(rights(...reads, 'products.write')).toEqual({ products: true, stock: false })
    expect(rights(...reads, 'products.write', 'inventory.write')).toEqual({
      products: true,
      stock: true,
    })
  })

  it('is nothing without either, or when products cannot be read', () => {
    expect(rights(...reads)).toEqual({ products: false, stock: false })
    expect(rights('inventory.read', 'inventory.write', 'products.write')).toEqual({
      products: false,
      stock: false,
    })
  })
})

describe('the request id', () => {
  const ids = () => {
    let n = 0
    return () => `id-${++n}`
  }

  it('stays for the same save and changes with the answer or the list', () => {
    const make = ids()
    const first = requestFor(null, { units: 5, serials: ['a'] }, make)
    expect(requestFor(first, { units: 5, serials: ['a'] }, make)).toBe(first)
    expect(requestFor(first, { units: 6, serials: ['a'] }, make).id).toBe('id-2')
    expect(requestFor(first, { units: 5, serials: ['a', 'b'] }, make).id).toBe('id-3')
  })
})

describe('a round that was saved', () => {
  it('counts the serials that were added and keeps the reason of the others', () => {
    const refused = [{ serial: 'b2', reason: 'sold', message: 'sold with #2614' }]
    expect(roundResult({ added: [{ id: '1', serial: 'c3' }], refused })).toEqual({
      saved: 1,
      refused: [{ serial: 'b2', message: 'sold with #2614' }],
    })
  })

  it('leaves only the boxes scanned meanwhile on the list', () => {
    const { scans: one } = addScan([], 'a1', 1)
    const { scans: two } = addScan(one, 'b2', 2)
    expect(withoutSent(two, ['A1']).map((s) => s.serial)).toEqual(['b2'])
  })
})

describe('words and small things', () => {
  it('show the variant with its own stock', () => {
    expect(itemStock(item(), newCodeCopy)).toBe('Black · 12 in stock')
    expect(itemStock(item({ variantTitle: 'Default', onHand: 24 }), newCodeCopy)).toBe(
      '24 in stock',
    )
    expect(itemStock(item({ onHand: 0 }), newCodeCopy)).toBe('Black · Out of stock')
    expect(itemStock(item({ trackInventory: false }), newCodeCopy)).toBe(
      'Black · Stock is not counted',
    )
  })

  it('name the scanner after the round', () => {
    const round = settleAt({ ...serial(item()), newStock: true }, 'round')
    expect(scannerWords(round, newCodeCopy)?.eyebrow).toBe('New stock')
    expect(scannerWords({ ...round, newStock: false }, newCodeCopy)?.eyebrow).toBe(
      'Already in stock',
    )
    expect(scannerWords(barcode(item()), newCodeCopy)).toBeNull()
  })

  it('keep each scanned product once, newest first', () => {
    const list = noteItem(noteItem([], item()), item({ variantId: 'v2' }))
    expect(noteItem(list, item({ onHand: 17 })).map((i) => [i.variantId, i.onHand])).toEqual([
      ['v1', 17],
      ['v2', 12],
    ])
  })

  it('read what the server says beside a refusal', () => {
    expect(refusalOf({ data: { code: 'BARCODE_TAKEN', variantName: 'Kurta / L' } })).toEqual({
      code: 'BARCODE_TAKEN',
      barcode: null,
      variantName: 'Kurta / L',
    })
    expect(refusalOf(new Error('x')).code).toBeNull()
  })

  it('put the code on a new product', () => {
    expect(newProduct('Mouse', '6499', { barcode: EAN })).toMatchObject({
      input: { variants: [{ pricePaise: 649900, barcode: EAN }] },
    })
    expect(newProduct('Mouse', '', { trackSerials: true })).toMatchObject({
      input: { trackSerials: true },
    })
  })
})

describe('Hindi copy', () => {
  it('has every text, with the same placeholders', () => {
    const texts = (o: object, at = ''): [string, string][] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === 'string' ? [[`${at}${k}`, v] as [string, string]] : texts(v, `${at}${k}.`),
      )
    const hi = new Map(texts(newCodeHi))
    const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    for (const [key, en] of texts(newCodeCopy)) {
      expect(hi.has(key), key).toBe(true)
      expect(marks(hi.get(key) ?? ''), key).toEqual(marks(en))
    }
  })
})
