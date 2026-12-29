/**
 * Parity cases for api-rs `shipments.importCourierBill` (src/procs/courier_bill.rs): small .xlsx
 * and .csv files laid out like each courier's real export (made-up AWBs and amounts only), each
 * read by the TS readers exactly as core courier-bill/import.ts reads it (`courierBillTables` +
 * `courierBills`, recomposed here because import.ts pulls in the database). Writes
 * `src/procs/courier_bill_cases.json`: per case the file as base64 and what TS read (format and
 * every bill, or the BAD_REQUEST message). `back: true` marks a file api-rs hands back to TS (a
 * date only V8's own guesser reads); `probes` records what `new Date(text)` gives for odd dates.
 *
 *   cd packages/core && bun --no-env-file ../../apps/api-rs/tools/courier_bill_gen.ts
 *
 * Pure: no database, no network.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseCsv } from '../../../packages/core/src/catalog/import-csv'
import {
  delhiveryWalletBills,
  isDelhiveryWallet,
} from '../../../packages/core/src/shipping/courier-bill/delhivery-wallet'
import {
  simpleBillColumns,
  simpleBills,
} from '../../../packages/core/src/shipping/courier-bill/simple-bill'
import { isZip, xlsxSheets } from '../../../packages/core/src/shipping/courier-bill/xlsx'

// fflate as core resolves it (this file sits outside packages/core).
const { strToU8, zipSync } = (await import(
  Bun.resolveSync('fflate', join(import.meta.dir, '../../../packages/core')),
)) as typeof import('fflate')

const MAX = 8_000_000

/** import.ts `courierBillTables` + `courierBills`, errors as their messages. */
function read(bytes: Uint8Array): unknown {
  try {
    if (bytes.length > MAX) throw new Error('The file is too large. Export a shorter date range.')
    let tables: string[][][]
    if (isZip(bytes)) {
      try {
        tables = xlsxSheets(bytes).map((s) => s.rows)
      } catch (err) {
        throw new Error(
          err instanceof Error && err.message ? err.message : 'The spreadsheet could not be read.',
        )
      }
    } else tables = [parseCsv(new TextDecoder().decode(bytes))]
    let format: string
    let bills: Map<string, any>
    if (tables.some((t) => t[0] && isDelhiveryWallet(t[0]))) {
      format = 'delhivery_wallet'
      bills = delhiveryWalletBills(tables)
    } else if (tables.some((t) => t[0] && simpleBillColumns(t[0]))) {
      format = 'simple'
      bills = simpleBills(tables)
    } else
      throw new Error(
        'This file has no AWB and charge columns. Upload the courier’s wallet export, or a sheet with AWB, Amount and Charged weight columns.',
      )
    return {
      format,
      bills: [...bills].map(([awb, b]) => [
        awb,
        {
          freightPaise: b.freightPaise ?? null,
          insurancePaise: b.insurancePaise ?? null,
          initialPaise: b.initialPaise ?? null,
          chargedWeightGrams: b.chargedWeightGrams ?? null,
          zone: b.zone ?? null,
          mode: b.mode ?? null,
          at: b.at ? b.at.toISOString() : null,
          entries: b.entries ?? [],
        },
      ]),
    }
  } catch (err) {
    return { error: (err as Error).message }
  }
}

// ---- a real-shaped .xlsx -------------------------------------------------------------------------

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A cell: a plain string goes to shared strings; objects pick another cell kind. */
type Cell =
  | string
  | { n: string; s?: number } // number cell (s: style index, 1 = a date format)
  | { inline: string }
  | { rich: string[] } // shared string in runs
  | { b: boolean }
  | { e: string }
  | { str: string } // formula string result
  | null

function col(n: number): string {
  let s = ''
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

function xlsx(
  sheets: { name: string; rows: Cell[][]; startCol?: number; startRow?: number }[],
  opts: { absoluteTargets?: boolean } = {},
): Uint8Array {
  const shared: string[] = []
  const sid = (s: string) => {
    const i = shared.indexOf(s)
    if (i >= 0) return i
    shared.push(s)
    return shared.length - 1
  }
  const richList: string[] = []
  const files: Record<string, Uint8Array> = {}
  sheets.forEach((sheet, si) => {
    const c0 = sheet.startCol ?? 0
    const r0 = sheet.startRow ?? 0
    const rows = sheet.rows
      .map((r, ri) => {
        const cells = r
          .map((v, ci) => {
            const ref = `${col(ci + c0)}${ri + r0 + 1}`
            if (v === null) return ''
            if (typeof v === 'string') return `<c r="${ref}" t="s"><v>${sid(v)}</v></c>`
            if ('n' in v) return `<c r="${ref}"${v.s ? ` s="${v.s}"` : ''}><v>${v.n}</v></c>`
            if ('inline' in v)
              return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v.inline)}</t></is></c>`
            if ('rich' in v) {
              richList.push(v.rich.join(''))
              const i = shared.length
              shared.push(`\u0000${richList.length - 1}`)
              return `<c r="${ref}" t="s"><v>${i}</v></c>`
            }
            if ('b' in v) return `<c r="${ref}" t="b"><v>${v.b ? 1 : 0}</v></c>`
            if ('e' in v) return `<c r="${ref}" t="e"><v>${esc(v.e)}</v></c>`
            return `<c r="${ref}" t="str"><f>A1</f><v>${esc(v.str)}</v></c>`
          })
          .join('')
        return `<row r="${ri + r0 + 1}">${cells}</row>`
      })
      .join('')
    files[`xl/worksheets/sheet${si + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}" xmlns:r="${RNS}"><sheetData>${rows}</sheetData></worksheet>`,
    )
  })
  // Rich text runs: recorded by position in `shared` with a marker.
  const richRuns = new Map<number, string[]>()
  sheets.forEach((sheet) =>
    sheet.rows.forEach((r) =>
      r.forEach((v) => {
        if (v && typeof v === 'object' && 'rich' in v) {
          const i = shared.findIndex((s, k) => s.startsWith('\u0000') && !richRuns.has(k))
          if (i >= 0) richRuns.set(i, v.rich)
        }
      }),
    ),
  )
  files['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join(
        '',
      )}<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
  )
  files['_rels/.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${NS}" xmlns:r="${RNS}"><sheets>${sheets
      .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  )
  const n = sheets.length
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${opts.absoluteTargets ? '/xl/' : ''}worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        '',
      )}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  )
  files['xl/styles.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${NS}"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  )
  files['xl/sharedStrings.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="${NS}" count="${shared.length}" uniqueCount="${shared.length}">${shared
      .map((s, i) => {
        const runs = richRuns.get(i)
        if (runs)
          return `<si>${runs.map((r) => `<r><rPr><b/></rPr><t xml:space="preserve">${esc(r)}</t></r>`).join('')}</si>`
        return `<si><t xml:space="preserve">${esc(s)}</t></si>`
      })
      .join('')}</sst>`,
  )
  return zipSync(files)
}

const csv = (rows: string[][], eol = '\n') =>
  rows
    .map((r) => r.map((c) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
    .join(eol) + eol

// ---- Delhivery's wallet export -----------------------------------------------------------------

const W_HEADER = [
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
const fr = (awb: string, st: string, cgm: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ wbn: awb, zn: 'D', md: 'E', cgm, st, pt: 'Pre-paid', ...extra })
const protect = JSON.stringify({
  description: { vas_type: 'protect', vas_plan: '1' },
  notes: 'Protect VAS Deduction',
})

const DEDUCTIONS: string[][] = [
  W_HEADER,
  ['2026-11-30 21:16:07', '262.88', '9000000001', 'TX1', 'debit', fr('9000000001', 'Manifested', 1470), 'success'],
  ['2026-12-01 16:48:56', '75.51', '9000000001', 'TX2', 'debit', protect, 'success'],
  ['2026-12-02 14:25:11', '769.39', '9000000001', 'TX3', 'debit', fr('9000000001', 'In Transit', 4061.6), 'success'],
  ['2026-11-27 10:00:00', '206.60', '9000000002', 'TX4', 'debit', fr('9000000002', 'Manifested', 500), 'success'],
  ['2026-12-01 14:02:30', '315.06', 'EPVASK1-ndr', 'TX5', 'debit', JSON.stringify({ description: { remarks: 'VAS: NDR' } }), 'success'],
  ['2026-12-03T09:00', '₹1,050.00', '9000000003', 'TX6', 'DEBIT', fr('9000000003', 'Manifested', '2500', { zn: ' C ', md: '' }), 'success'],
  ['2026-12-04 10:00:00', '99.5', '9000000004', '', 'debit', fr('9000000004', 'Manifested', null), 'success'],
  ['2026-12-04 10:00:00', '99.5', '9000000004', '', 'debit', fr('9000000004', 'Manifested', null), 'success'],
  ['2026-12-05 11:00:00', '0', '9000000005', 'TX7', 'debit', fr('9000000005', 'Manifested', 300), 'success'],
  ['2026-12-05 11:00:00', '120', '12345', 'TX8', 'debit', fr('12345', 'Manifested', 300), 'success'],
  ['2026-02-31 11:00:00', '130', '9000000006', 'TX9', 'debit', fr('9000000006', 'Manifested', [700]), 'success'],
  ['2026-12-06 24:00:00', '140', '9000000007', 'TX10', 'debit', fr('9000000007', 'Manifested', true), 'success'],
  ['2026-13-06 10:00:00', '150', '9000000008', 'TX11', 'debit', fr('9000000008', 'Manifested', 100), 'success'],
  ['06-12-2026 10:00', '150', '9000000008', 'TX12', 'debit', fr('9000000008', 'Manifested', 100), 'success'],
  ['2026-12-07 10:00:00', '160', '9000000009', 'TX13', 'refund', fr('9000000009', 'Manifested', 100), 'success'],
  ['2026-12-07 10:00:00', '170', '9000000009', 'TX14', 'debit', 'not json', 'success'],
  ['2026-12-07 10:00:00', '170', '9000000009', 'TX15', 'debit', JSON.stringify({ st: '  ', cgm: 5 }), 'success'],
  ['2026-12-07 10:00:00.5', '0.004', '9000000010', 'TX16', 'debit', fr('9000000010', 'Manifested', 0.4), 'success'],
  ['2026-12-08 10:00:00', ' 1 234 ', '9000000011', 'TX17', 'debit', JSON.stringify([1, 2]), 'success'],
]
const REFUNDS: string[][] = [
  W_HEADER,
  ['2026-12-02 14:25:11', '262.88', '9000000001', 'TX20', 'credit', fr('9000000001', 'In Transit', 1470), 'success'],
  ['2026-11-28 09:00:00', '206.60', '9000000002', 'TX21', 'credit', fr('9000000002', 'Not Picked', 500), 'success'],
  ['2026-12-03 12:00:00', '500', '9000000001', 'TX22', 'credit', JSON.stringify({ notes: 'Claim settled - CMS' }), 'success'],
  // A refund before the export's first debit (the booking was before the window).
  ['2026-12-01 08:00:00', '300', '9000000012', 'TX23', 'credit', fr('9000000012', 'Manifested', 900), 'success'],
  ['2026-12-01 08:00:00', '450', '9000000012', 'TX24', 'debit', fr('9000000012', 'In Transit', 1900, { zn: 'E', md: 'S' }), 'success'],
  ['2026-12-09 08:00:00', '40', '9000000013', 'TX25', 'credit', protect, 'success'],
]

const cases: { name: string; bytes: Uint8Array; back?: boolean }[] = []
const add = (name: string, bytes: Uint8Array, back = false) => cases.push({ name, bytes, back })
const u8 = (s: string) => new TextEncoder().encode(s)

const asCells = (rows: string[][], numericCols: number[] = []): Cell[][] =>
  rows.map((r, ri) => r.map((v, ci) => (ri > 0 && numericCols.includes(ci) && /^\d+(\.\d+)?$/.test(v) ? { n: v } : v)))

add(
  'delhivery wallet xlsx (5 sheets, AWB Deductions repeats Deductions)',
  xlsx([
    { name: 'Summary', rows: [['Total', { n: '1' }]] },
    { name: 'Deductions', rows: asCells(DEDUCTIONS, [1, 2]) },
    { name: 'Refunds', rows: asCells(REFUNDS, [1]) },
    { name: 'AWB Deductions', rows: asCells(DEDUCTIONS) },
    { name: 'AWB Refunds', rows: asCells(REFUNDS) },
  ]),
)
add('delhivery wallet csv (deductions)', u8(csv(DEDUCTIONS)))
add('delhivery wallet csv crlf + bom (refunds)', u8(`\ufeff${csv(REFUNDS, '\r\n')}`))
add('delhivery wallet csv double bom', u8(`\ufeff\ufeff${csv(REFUNDS)}`))
add(
  'delhivery wallet xlsx, columns from D, header row 3, absolute sheet targets',
  xlsx(
    [
      { name: 'Deductions', rows: asCells(DEDUCTIONS.slice(0, 6), [1]), startCol: 3, startRow: 2 },
      { name: 'Refunds', rows: asCells(REFUNDS.slice(0, 3)).map((r) => [...r].reverse()) },
    ],
    { absoluteTargets: true },
  ),
)
add(
  'delhivery wallet xlsx, cell kinds (inline, rich, bool, error, formula, date style)',
  xlsx([
    {
      name: 'Deductions',
      rows: [
        [...W_HEADER.slice(0, 6), 'Flag', 'Err', 'When'],
        [{ inline: '2026-12-10 10:00:00' }, { n: '262.88000000000002' }, { n: '9000000020' }, { rich: ['T', 'X30'] }, { str: 'debit' }, { inline: fr('9000000020', 'Manifested', 1500) }, { b: true }, { e: '#N/A' }, { n: '46358.5', s: 1 }],
        [{ inline: ' 2026-12-11 10:00:00 ' }, { n: '1E2' }, { n: '9000000020' }, { n: '31' }, 'credit', { rich: ['{"st":"RTO",', '"cgm":"1500"}'] }, { b: false }, { e: '#DIV/0!' }, null],
      ],
    },
  ]),
)

// ---- simple bill sheets (each courier's panel copied into simple columns) ---------------------

add(
  'rapidshyp-like csv (Billed Amount, Billed Weight (g), Billed On)',
  u8(
    csv([
      ['AWB', 'Courier', 'Billed Amount', 'Billed Weight (g)', 'Billed On'],
      ['RS1000001', 'Delhivery', '₹ 112.10', '1500', '2026-12-02 14:25'],
      ['RS1000002', 'Ekart', 'Rs. 1,200', '850.6', '2026-12-02'],
      ['RS1000003', 'Ekart', 'INR 50', '', '2026-12-02T10:00:00Z'],
      ['RS1000004', 'Ekart', '', '0', ''],
      ['RS1000005', 'Ekart', '-5', '100', '2026-12-02'],
      ['', 'Ekart', '10', '100', '2026-12-02'],
      ['RS1000001', 'Delhivery', '130.555', '1600', '2026-12-03 09:00:30'],
      ['RS1000006', 'Ekart', 'abc', '100', '2026-12-02'],
      ['RS1000007', 'Ekart', '12', '100', '2026-02-31'],
      ['RS1000008', 'Ekart', '12', '100', '2026-12-02 24:00'],
      ['RS1000009', 'Ekart', '12', '100', '2026-13-02'],
      ['RS1000010', 'Ekart', '12', '100', '2026-12-02T10:00:00.1234+02:00'],
      ['RS1000011', 'Ekart', '12', '100', '2026-12'],
      ['RS1000012', 'Ekart', '12', '100', '2026'],
      ['RS1000013', 'Ekart', '12', '100', '+002026-12-02T00:00Z'],
      ['RS1000014', 'Ekart', '1e3', '100', '2026-12-02T23:59:59-05:00'],
      ['RS1000015', 'Ekart', 'Infinity', '100', '2026-12-02'],
      ['RS1000016', 'Ekart', '0x10', '100', '2026-12-02'],
    ]),
  ),
)
add(
  'xpressbees-like xlsx (Tracking Number, Shipping Charges, Chargeable Weight (gm))',
  xlsx([
    { name: 'Info', rows: [['Statement'], ['Period', '1-30 Nov']] },
    {
      name: 'Bill',
      rows: [
        ['Tracking Number', 'Shipping Charges', 'Chargeable Weight (gm)', 'Date'],
        [{ n: '1424110000001' }, { n: '84.96' }, { n: '500' }, '2026-11-02'],
        [{ n: '1424110000002' }, { n: '112' }, { n: '1000' }, null],
        ['1424110000003', '90.00', '750', '2026-11-04 08:00:00'],
      ],
    },
    { name: 'Later', rows: [['AWB', 'Amount'], ['XB9', '1']] },
  ]),
)
add(
  'shadowfax-like csv (Waybill, Total charge, Charged weight (kg), Charged on)',
  u8(
    csv([
      ['Waybill', 'Total charge', 'Charged weight (kg)', 'Charged on', 'Note'],
      ['SF100001', '1,234.50', '0.5', '2026-12-01', 'quoted "a, b"\nsecond line'],
      ['SF100002', '45', '1.2345', '2026-12-01 10:00', ''],
      ['  ', '', '', '', ''],
    ]),
  ),
)
add(
  'ekart-like csv (tracking id, Charges, weight in grams)',
  u8(csv([['tracking id', 'Charges', 'Billed weight grams'], ['EK1', '10', '250'], ['EK2', '20', '300.4']])),
)
add(
  'shiprocket export headers (AWB Code) are not a simple bill',
  u8(csv([['Order ID', 'AWB Code', 'Freight Total Amount'], ['1', 'SR1', '100']])),
)
add('no AWB/charge columns', u8(csv([['name', 'price'], ['x', '1']])))
add('header only', u8(csv([['AWB', 'Amount']])))
add('empty csv', u8(''))
add('awb + chargesheet column is no amount', u8(csv([['AWB', 'Chargesheet'], ['1', '2']])))
add('broken zip', u8('PK\u0003\u0004garbage that is not a zip at all'))
add('zip with no workbook', zipSync({ 'readme.txt': strToU8('hello') }))
add('dd/mm date hands back', u8(csv([['AWB', 'Amount', 'Date'], ['A1', '10', '02/12/2026']])), true)
add('local date-time (with milliseconds) hands back', u8(csv([['AWB', 'Amount', 'Date'], ['A1', '10', '2026-12-02T10:00:00.5']])), true)
add(
  'simple xlsx with a date-styled serial in the date column hands back',
  xlsx([{ name: 'S', rows: [['AWB', 'Amount', 'Date'], ['A1', { n: '10' }, { n: '46358', s: 1 }]] }]),
  true,
)

const PROBES = ['N/A', '-', 'pending', 'Dec', '46358', '46358.5', '2 Dec 2026', '2026-12-02T10:00:00', '2026-02-31T00:00Z', '2026-12-02T24:00Z', '2026-12-02t10:00Z']
const probes = Object.fromEntries(
  PROBES.map((p) => {
    const d = new Date(p)
    return [p, Number.isNaN(d.getTime()) ? null : d.toISOString()]
  }),
)

const out = cases.map((c) => ({
  name: c.name,
  base64: Buffer.from(c.bytes).toString('base64'),
  ...(c.back ? { back: true } : {}),
  ts: read(c.bytes),
}))
const file = join(import.meta.dir, '../src/procs/courier_bill_cases.json')
writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`)
console.log(`wrote ${out.length} cases to ${file}`)
console.log('probes', JSON.stringify(probes, null, 1))
console.log('tz', Intl.DateTimeFormat().resolvedOptions().timeZone)
