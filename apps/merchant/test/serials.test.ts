/** Serial numbers on the phone: the scan list, the receipt check, the parcel's picks and cards. */
import { serialKey } from '@commerce/core/serials'
import { describe, expect, it } from 'vitest'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { kept } from '@/lib/kept'
import {
  addPick,
  dropPick,
  type PackPick,
  packCard,
  packId,
  pickedLines,
  scannedItem,
  unitsLeft,
} from '@/lib/pack-serials'
import { packWords } from '@/lib/pack-words'
import {
  addScan,
  afterSave,
  outstanding,
  REPEAT_MS,
  receiptLanded,
  type Scans,
  scanKey,
  stillInView,
  toSend,
  undoScan,
} from '@/lib/serial-scan'
import type { PackingItem, PackScan, SerialRow, SerialUnit } from '@/lib/serial-types'
import { cameInWords, claimCount, lifeWords, warrantyWords } from '@/lib/serial-words'

const scanAll = (codes: string[], opts?: Parameters<typeof addScan>[3]) =>
  codes.reduce<Scans>((scans, code, i) => addScan(scans, code, i, opts).scans, [])

describe('scanKey', () => {
  it('compares scans as the server does', () => {
    for (const raw of [
      'hl24k 00871',
      ' HL24K-00871\r\n',
      'HL\u001d24\tK',
      'ab  12',
      '',
      '\u0000',
    ]) {
      expect(scanKey(raw)).toBe(serialKey(raw))
    }
  })
})

describe('stillInView', () => {
  it('drops the same label until it has been out of view for a moment', () => {
    const seen = new Map<string, number>()
    expect(stillInView(seen, 'HL-1', 0)).toBe(false)
    expect(stillInView(seen, 'HL-1', 100)).toBe(true)
    // It stayed in view the whole time, so it is still the same read.
    expect(stillInView(seen, 'hl-1', 100 + REPEAT_MS - 1)).toBe(true)
    expect(stillInView(seen, 'HL-1', 100 + 2 * REPEAT_MS)).toBe(false)
  })

  it('keeps two labels that are in view together apart', () => {
    const seen = new Map<string, number>()
    expect(stillInView(seen, 'HL-1', 0)).toBe(false)
    expect(stillInView(seen, 'HL-2', 50)).toBe(false)
    expect(stillInView(seen, 'HL-1', 100)).toBe(true)
    expect(stillInView(seen, 'HL-2', 150)).toBe(true)
  })
})

describe('addScan', () => {
  it('counts each box once, newest first', () => {
    const scans = scanAll(['HL-1', 'HL-2', 'hl-1', 'HL-3'])
    expect(scans.map((s) => s.serial)).toEqual(['HL-3', 'HL-2', 'HL-1'])
    expect(addScan(scans, 'HL -2', 9)).toEqual({ scans, result: 'twice' })
  })

  it('leaves out what is not a serial', () => {
    expect(addScan([], '', 0).result).toBe('notSerial')
    expect(addScan([], 'x'.repeat(101), 0).result).toBe('notSerial')
    expect(addScan([], 'https://maker.example/hl', 0).result).toBe('notSerial')
    const own = ['8901234567890', null, 'HL-N-BLK']
    expect(addScan([], 'hl-n-blk', 0, { own }).result).toBe('product')
    expect(addScan([], '8901234567890', 0, { own }).result).toBe('product')
    expect(addScan([], 'HL-1', 0, { own }).result).toBe('added')
  })

  it('stops at what is still to come', () => {
    const scans = scanAll(['A', 'B', 'C'], { limit: 2 })
    expect(scans).toHaveLength(2)
    expect(addScan(scans, 'D', 1, { limit: 2 }).result).toBe('full')
    expect(addScan(undoScan(scans, 'A'), 'D', 1, { limit: 2 }).result).toBe('added')
  })
})

describe('undo and save', () => {
  it('sends in scanning order without the one taken off', () => {
    expect(toSend(undoScan(scanAll(['A', 'B', 'C']), 'B'))).toEqual(['A', 'C'])
  })

  it('keeps every scan when nothing was saved, and sends the same again', () => {
    const scans = scanAll(['A', 'B'])
    expect(afterSave(scans, { added: [], refused: [] })).toEqual(scans)
    expect(toSend(scans)).toEqual(['A', 'B'])
  })

  it('keeps the refused ones with why, and sends them no more', () => {
    const scans = scanAll(['A', 'B', 'C', 'D'])
    const left = afterSave(scans, {
      added: [{ serial: 'A' }],
      refused: [
        { serial: 'B', reason: 'in_stock', message: 'Already in stock' },
        { serial: 'C', reason: 'sold', message: 'Already sold' },
      ],
    })
    expect(left.map((s) => [s.serial, s.problem])).toEqual([
      ['D', null],
      ['C', 'Already sold'],
    ])
    expect(toSend(left)).toEqual(['D'])
  })
})

describe('receiving', () => {
  it('counts what is still to come', () => {
    expect(outstanding({ quantity: 20, received: 6, rejected: 1 })).toBe(13)
    expect(outstanding({ quantity: 2, received: 3, rejected: 0 })).toBe(0)
  })

  it('tells whether a receipt with a lost answer went in', () => {
    expect(receiptLanded(6, 6, 7)).toBe('notSaved')
    expect(receiptLanded(6, 13, 7)).toBe('done')
    expect(receiptLanded(6, 8, 7)).toBe('changed')
  })
})

describe('kept', () => {
  it('holds each value until it is cleared, and tells the screens', () => {
    const store = kept<number[]>([])
    let told = 0
    const stop = store.subscribe(() => {
      told += 1
    })
    store.update('a', (n) => [...n, 1])
    expect([store.get('a'), store.get('b')]).toEqual([[1], []])
    // The same empty value each time, or the screen would draw forever.
    expect(store.get('b')).toBe(store.get('c'))
    store.clear('a')
    stop()
    store.update('a', () => [2])
    expect(told).toBe(2)
  })
})

const item = (variantId: string, toScan: number, scanned = 0): PackingItem => ({
  lineId: 'l1',
  variantId,
  name: `Item ${variantId}`,
  partOf: null,
  sku: null,
  imageUrl: null,
  toScan,
  scanned,
  packed: [],
  packedWithout: 0,
})
const pick = (serial: string, variantId = 'v1', lineId = 'l1'): PackPick => ({
  lineId,
  variantId,
  serial,
})
const unit = {
  serial: 'HL-1',
  status: 'in_stock',
  product: { title: 'Hyperlight X', variantId: 'v1', variantTitle: 'Black' },
  order: null,
} as unknown as SerialRow
const scan = (result: PackScan['result'], more: Partial<PackScan> = {}): PackScan => ({
  order: { id: 'o1', number: 2614, customerName: 'Zaid', city: 'Kolkata' },
  items: [item('v1', 1)],
  result,
  message: null,
  serial: 'HL-1',
  unit,
  lineId: null,
  needs: ['Hyperlight N'],
  ...more,
})

describe('picks', () => {
  it('holds a unit once, and gives each line its serials', () => {
    const picks = [pick('A'), pick('a'), pick('B', 'v2'), pick('C', 'v3', 'l2')].reduce<PackPick[]>(
      addPick,
      [],
    )
    expect(pickedLines(picks)).toEqual([
      { lineId: 'l1', serials: ['A', 'B'] },
      { lineId: 'l2', serials: ['C'] },
    ])
    expect(pickedLines(dropPick([pick('A')], 'A'))).toBeUndefined()
  })

  it('counts the units left per item, also inside one bundle line', () => {
    const items = [item('v1', 2), item('v2', 1)]
    expect(unitsLeft(items, [])).toBe(3)
    expect(unitsLeft(items, [pick('A'), pick('B', 'v2')])).toBe(1)
    expect(unitsLeft([], [])).toBe(0)
  })

  it('keeps parcels of one order apart', () => {
    expect(packId('o', null)).not.toBe(packId('o', 'p'))
  })
})

describe('packCard', () => {
  it('offers to pack only the right unit', () => {
    const results = ['scanned', 'enough', 'wrong_product', 'already_sold', 'not_in_stock'] as const
    expect(packCard(scan('ok'), true)).toMatchObject({ kind: 'right', action: 'pack' })
    for (const r of results) {
      expect(packCard(scan(r), true)).toMatchObject({ action: 'another', addTo: [] })
    }
  })

  it('offers to add an unknown number only with the permission, to items still open', () => {
    const unknown = scan('unknown', { unit: null, items: [item('v1', 1, 1), item('v2', 1)] })
    expect(packCard(unknown, true).addTo.map((i) => i.variantId)).toEqual(['v2'])
    expect(packCard(unknown, false).addTo).toEqual([])
  })

  it('says how many are scanned once this one is packed', () => {
    const right = scan('ok', { lineId: 'l1', items: [item('v1', 3, 1)] })
    expect(scannedItem(right)?.n).toBe(2)
    expect(scannedItem(scan('unknown', { unit: null }))).toBeNull()
  })

  it('names what was scanned and what the order needs', () => {
    const say = (s: PackScan, canAdd = true) => packWords(s, packCard(s, canAdd), serialsCopy.pack)
    expect(say(scan('wrong_product'))).toEqual({
      lead: '#2614 needs Hyperlight N',
      rest: expect.stringMatching(/^You scanned Hyperlight X.*Black/),
    })
    const order = { id: 'o', number: 2481 } as SerialRow['order']
    expect(say(scan('already_sold', { unit: { ...unit, order } })).lead).toBe(
      'It went out with order #2481.',
    )
    const unknown = scan('unknown', { unit: null })
    expect(say(unknown).lead).toBe('HL-1 is not in your serial numbers.')
    expect(say(unknown).rest).not.toBe(say(unknown, false).rest)
    expect(say(scan('not_in_stock', { unit: { ...unit, status: 'returned' } })).lead).toContain(
      'came back',
    )
  })
})

describe('the unit page words', () => {
  const w = (state: SerialRow['warranty']['state'], daysLeft: number | null = null) =>
    warrantyWords(
      {
        state,
        daysLeft,
        startsAt: '2026-12-14 10:00:00+00',
        startFrom: 'delivered',
      } as unknown as SerialRow['warranty'],
      serialsCopy.unit,
    )

  it('puts the warranty in plain words', () => {
    expect(w('covered', 360)).toMatchObject({
      big: '360 days',
      note: 'Counted from the delivery on 14 Dec 2026.',
    })
    expect([w('covered', 1).big, w('covered', 0).big, w('ended').big]).toEqual([
      '1 day',
      'Last day',
      'Ended',
    ])
    expect(w('none').big).toBe('Not set')
    expect(w('not_sold').note).toBe('Starts on the day it is sold.')
  })

  it('tells the life of the unit', () => {
    const e = (kind: string, more = {}) =>
      ({
        kind,
        order: null,
        purchaseOrder: null,
        return: null,
        note: null,
        ...more,
      }) as unknown as SerialUnit['life'][number]
    const words = serialsCopy.unit.events
    const order = { id: 'o1', number: 2481 }
    const now = { orderId: 'o1', name: 'Asha' }
    expect(lifeWords(e('packed', { order }), words, now)).toBe('Sold to Asha · #2481')
    expect(lifeWords(e('packed', { order }), words, { ...now, orderId: 'o2' })).toBe('Sold · #2481')
    expect(lifeWords(e('received', { purchaseOrder: { number: 33 } }), words, null)).toBe(
      'Received with #PO33',
    )
    expect(lifeWords(e('unpacked'), words, null)).toBe('Taken out of the parcel')
    const claim = { id: 'r1', label: 'W-1', kind: 'warranty' }
    expect(claimCount([e('returned', { return: claim }), e('replaced', { return: claim })])).toBe(1)
    expect(cameInWords({ ...unit, cameInWith: null, addedAt: new Date(0) }, serialsCopy.unit)).toBe(
      'Added by hand · 1 Jan',
    )
  })
})

describe('Hindi copy', () => {
  it('has every text, with the same placeholders', () => {
    const texts = (o: object, at = ''): [string, string][] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === 'string' ? [[`${at}${k}`, v] as [string, string]] : texts(v, `${at}${k}.`),
      )
    const hi = new Map(texts(serialsHi))
    const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    const same = ['purchaseOrder', 'orderNumber']
    for (const [key, en] of texts(serialsCopy)) {
      if (same.includes(key)) continue
      expect(hi.has(key), key).toBe(true)
      expect(marks(hi.get(key) ?? ''), key).toEqual(marks(en))
    }
  })
})
