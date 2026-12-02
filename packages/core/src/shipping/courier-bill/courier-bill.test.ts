/** SOURCE OF TRUTH: courier bill reader tests (pure) — Delhivery wallet export, simple bill sheets, the .xlsx reader, rechargeOf. Rows copied from a real Delhivery wallet export's shape with made-up AWBs and no account names. */

import type { StoreTx } from '@commerce/db'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { parseCsv } from '../../catalog/import-csv'
import { rechargeOf } from '../recharge'
import { delhiveryWalletBills } from './delhivery-wallet'
import { importCourierBill } from './import'
import { simpleBills } from './simple-bill'
import { xlsxSheets } from './xlsx'

const HEADER = [
  'Date & Time',
  'Miles',
  'AWB',
  'Txn ID',
  'Type',
  'Description',
  'Status',
  'Client',
  'Mode',
  'Zone',
  'Chargeable weight',
  'Shipment status',
  'Closure date',
]

const freight = (awb: string, st: string, cgm: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ wbn: awb, zn: 'D', md: 'E', cgm, st, pt: 'Pre-paid', ...extra })
const protect = JSON.stringify({
  description: { vas_type: 'protect', vas_plan: '1' },
  notes: 'Protect VAS Deduction',
})

/* A re-weigh (booked 1.47 kg, charged 4.06 kg), a cancelled one, a Protect charge, a claim payout
   and an account-wide service with no AWB. */
const DEDUCTIONS = [
  HEADER,
  [
    '2026-11-30 21:16:07',
    '262.88',
    '9000000001',
    'TX1',
    'debit',
    freight('9000000001', 'Manifested', 1470),
    'success',
  ],
  ['2026-12-01 16:48:56', '75.51', '9000000001', 'TX2', 'debit', protect, 'success'],
  [
    '2026-12-02 14:25:11',
    '769.39',
    '9000000001',
    'TX3',
    'debit',
    freight('9000000001', 'In Transit', 4061.6),
    'success',
  ],
  [
    '2026-11-27 10:00:00',
    '206.60',
    '9000000002',
    'TX4',
    'debit',
    freight('9000000002', 'Manifested', 500),
    'success',
  ],
  [
    '2026-12-01 14:02:30',
    '315.06',
    'EPVASK1-ndr',
    'TX5',
    'debit',
    JSON.stringify({ description: { remarks: 'VAS: NDR' } }),
    'success',
  ],
]
const REFUNDS = [
  HEADER,
  [
    '2026-12-02 14:25:11',
    '262.88',
    '9000000001',
    'TX6',
    'credit',
    freight('9000000001', 'In Transit', 4061.6),
    'success',
  ],
  [
    '2026-11-27 16:53:49',
    '206.60',
    '9000000002',
    'TX7',
    'credit',
    JSON.stringify({ st: 'Not Picked', md: 'E' }),
    'success',
  ],
  [
    '2026-11-28 22:21:29',
    '450.00',
    '9000000002',
    'TX8',
    'credit',
    JSON.stringify({ notes: 'Claim settled - CMS' }),
    'success',
  ],
]

describe('Delhivery wallet export', () => {
  it('nets a re-weigh to the new charge, with the charged weight, zone, mode and time', () => {
    const bills = delhiveryWalletBills([DEDUCTIONS, REFUNDS])
    const b = bills.get('9000000001')
    expect(b?.freightPaise).toBe(76_939)
    expect(b?.initialPaise).toBe(26_288)
    expect(b?.insurancePaise).toBe(7551)
    expect(b?.chargedWeightGrams).toBe(4062)
    expect(b?.zone).toBe('D')
    expect(b?.mode).toBe('E')
    expect(b?.at?.toISOString()).toBe('2026-12-02T08:55:11.000Z')
    expect(b?.entries?.map((e) => e.paise)).toEqual([26_288, 7551, -26_288, 76_939])
  })

  it('a Not Picked refund brings a cancelled parcel to 0; a claim payout is not freight', () => {
    expect(delhiveryWalletBills([DEDUCTIONS, REFUNDS]).get('9000000002')?.freightPaise).toBe(0)
  })

  it('leaves out account-wide services and counts a row repeated across sheets once', () => {
    const bills = delhiveryWalletBills([DEDUCTIONS, DEDUCTIONS, REFUNDS])
    expect([...bills.keys()].sort()).toEqual(['9000000001', '9000000002'])
    expect(bills.get('9000000001')?.freightPaise).toBe(76_939)
  })

  it('an export that starts at the re-charge still gives the full charge', () => {
    const late = [HEADER, DEDUCTIONS[3] as string[]]
    const bill = delhiveryWalletBills([late, REFUNDS.slice(0, 2)]).get('9000000001')
    expect(bill?.freightPaise).toBe(76_939)
    expect(bill?.initialPaise).toBe(26_288)
  })

  it('a Protect charge alone names no freight', () => {
    const only = [HEADER, DEDUCTIONS[2] as string[]]
    const bill = delhiveryWalletBills([only]).get('9000000001')
    expect(bill?.freightPaise).toBeNull()
    expect(bill?.insurancePaise).toBe(7551)
  })
})

describe('simple bill sheet', () => {
  it('reads AWB, amount and charged weight in kg or grams', () => {
    const kg = simpleBills([
      [
        ['AWB', 'Charged weight (kg)', 'Total charge'],
        ['A1', '2.5', '₹1,210.50'],
      ],
    ])
    expect(kg.get('A1')).toMatchObject({ freightPaise: 121_050, chargedWeightGrams: 2500 })
    const g = simpleBills([
      [
        ['Waybill', 'Charged weight (g)', 'Amount'],
        ['A2', '750', '80'],
      ],
    ])
    expect(g.get('A2')).toMatchObject({ freightPaise: 8000, chargedWeightGrams: 750 })
  })

  it('refuses a file with no AWB or charge column', async () => {
    await expect(
      importCourierBill({} as StoreTx, {
        provider: 'delhivery',
        bytes: new TextEncoder().encode(`Name,Phone${String.fromCharCode(10)}A,1`),
      }),
    ).rejects.toThrow(/AWB/)
  })
})

/** A minimal .xlsx: shared strings, an inline string and a number cell. */
function xlsx(sheets: Record<string, string[][]>): Uint8Array {
  const shared: string[] = []
  const sid = (s: string) => {
    const i = shared.indexOf(s)
    return i >= 0 ? i : shared.push(s) - 1
  }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
  const files: Record<string, Uint8Array> = {}
  const names = Object.keys(sheets)
  names.forEach((name, i) => {
    const rows = (sheets[name] ?? [])
      .map(
        (r, ri) =>
          `<row r="${ri + 1}">${r
            .map((v, ci) => {
              const ref = `${String.fromCharCode(65 + ci)}${ri + 1}`
              if (/^\d+(\.\d+)?$/.test(v) && ci === 1) return `<c r="${ref}"><v>${v}</v></c>`
              if (ci === 4) return `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`
              return `<c r="${ref}" t="s"><v>${sid(v)}</v></c>`
            })
            .join('')}</row>`,
      )
      .join('')
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
    )
  })
  files['xl/workbook.xml'] = strToU8(
    `<workbook xmlns:r="r"><sheets>${names
      .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  )
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<Relationships>${names
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="ws" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join('')}</Relationships>`,
  )
  files['xl/sharedStrings.xml'] = strToU8(
    `<sst>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`,
  )
  return zipSync(files)
}

describe('xlsx reader', () => {
  it('reads every sheet by name, with shared, inline and number cells', () => {
    const bytes = xlsx({ Summary: [['Total', '1']], Deductions: DEDUCTIONS, Refunds: REFUNDS })
    const sheets = xlsxSheets(bytes)
    expect(sheets.map((s) => s.name)).toEqual(['Summary', 'Deductions', 'Refunds'])
    expect(sheets[1]?.rows[1]?.[5]).toBe(DEDUCTIONS[1]?.[5])
    expect(sheets[1]?.rows[1]?.[4]).toBe('debit')
  })

  it('an uploaded wallet .xlsx and the same rows as CSV give the same bills', () => {
    const fromXlsx = delhiveryWalletBills(
      xlsxSheets(xlsx({ Deductions: DEDUCTIONS, Refunds: REFUNDS })).map((s) => s.rows),
    )
    expect(fromXlsx.get('9000000001')?.freightPaise).toBe(76_939)
    const csv = [...DEDUCTIONS, ...REFUNDS.slice(1)]
      .map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const fromCsv = delhiveryWalletBills([parseCsv(csv)])
    expect(fromCsv.get('9000000001')?.freightPaise).toBe(76_939)
  })
})

describe('rechargeOf', () => {
  it('counts a higher bill or a heavier charged weight, not rounding', () => {
    const base = { weightGrams: 1470, bookedChargePaise: 26_288 }
    expect(rechargeOf({ ...base, chargedWeightGrams: 4062, billedChargePaise: 76_939 })).toEqual({
      extraPaise: 50_651,
      weightUpGrams: 2592,
      recharged: true,
    })
    expect(
      rechargeOf({ ...base, chargedWeightGrams: 1500, billedChargePaise: 26_300 }).recharged,
    ).toBe(false)
    expect(
      rechargeOf({
        weightGrams: null,
        chargedWeightGrams: null,
        bookedChargePaise: null,
        billedChargePaise: 100,
      }),
    ).toEqual({ extraPaise: 0, weightUpGrams: 0, recharged: false })
  })
})
