import { Image, Rect, Svg, Text, View } from '@react-pdf/renderer'
import { code128Widths } from '../barcode'
import type { PrintableDocument } from '../challan'
import type { Party } from '../snapshot'
import type { TemplateView } from './view'

type BarcodeProps = {
  value: string
  height?: number
  module?: number
  color?: string
  /** Overrides for the number under the bars (the Polish template's grey caption). */
  textStyle?: { fontSize?: number; fontWeight?: number; color?: string; letterSpacing?: number }
}

/** Code 128 drawn as rectangles; no image step, crisp at any zoom. */
export function Barcode({
  value,
  height = 28,
  module = 0.9,
  color = '#000000',
  textStyle,
}: BarcodeProps) {
  const widths = code128Widths(value)
  const quiet = 10 * module
  const total = widths.reduce((a, w) => a + w, 0) * module + quiet * 2
  let x = quiet
  const bars = widths.flatMap((w, i) => {
    const at = x
    x += w * module
    return i % 2 === 0 ? [{ x: at, w: w * module }] : []
  })
  return (
    <View style={{ alignItems: 'center' }}>
      <Svg width={total} height={height} viewBox={`0 0 ${total} ${height}`}>
        {bars.map((b) => (
          <Rect key={b.x} x={b.x} y={0} width={b.w} height={height} fill={color} />
        ))}
      </Svg>
      <Text style={{ fontSize: 6.5, marginTop: 1.5, letterSpacing: 0.6, ...textStyle }}>
        {value}
      </Text>
    </View>
  )
}

/**
 * The e-invoice QR slot (rule 48(4) IRN QR). Empty until an e-invoicing
 * provider fills `doc.einvoice`, so the layout never shifts when it arrives.
 */
export function QrSlot({ doc, size = 64 }: { doc: PrintableDocument; size?: number }) {
  if (!doc.einvoice) return null
  return (
    <View style={{ alignItems: 'center', gap: 2 }}>
      <Image src={doc.einvoice.qrPng} style={{ width: size, height: size }} />
      <Text style={{ fontSize: 5.5 }}>IRN {doc.einvoice.irn.slice(0, 16)}...</Text>
    </View>
  )
}

type PartyLinesProps = {
  party: Party
  showGstin: boolean
  muted: string
  size?: number
}

/** Name, address, state and GSTIN, as rule 46 wants them. */
export function PartyLines({ party, showGstin, muted, size = 8 }: PartyLinesProps) {
  return (
    <View style={{ gap: 1.5 }}>
      <Text style={{ fontSize: size + 1, fontWeight: 600 }}>{party.name}</Text>
      {party.address.map((line) => (
        <Text key={line} style={{ fontSize: size, color: muted }}>
          {line}
        </Text>
      ))}
      {party.state ? (
        <Text style={{ fontSize: size, color: muted }}>
          State: {party.state.name}, code {party.state.gstCode}
        </Text>
      ) : null}
      {showGstin && party.gstin ? (
        <Text style={{ fontSize: size, fontWeight: 600 }}>GSTIN: {party.gstin}</Text>
      ) : null}
      {party.phone ? <Text style={{ fontSize: size, color: muted }}>{party.phone}</Text> : null}
    </View>
  )
}

/** One row of the totals block. */
export function SumRow({
  label,
  value,
  strong,
  size = 8,
  muted,
}: {
  label: string
  value: string
  strong?: boolean
  size?: number
  muted: string
}) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 1.5 }}>
      <Text
        style={{
          fontSize: size,
          color: strong ? '#111111' : muted,
          fontWeight: strong ? 700 : 400,
        }}
      >
        {label}
      </Text>
      <Text style={{ fontSize: size, fontWeight: strong ? 700 : 400 }}>{value}</Text>
    </View>
  )
}

/**
 * On a pre-order's tax invoice: the advance its receipt voucher (rule 50)
 * recorded, adjusted against the invoice value, and what was paid on top.
 */
export function AdvanceRows({
  doc,
  view,
  muted,
}: {
  doc: PrintableDocument
  view: TemplateView
  muted: string
}) {
  if (!doc.advance) return null
  const rest = Math.max(0, doc.totals.totalPaise - doc.advance.amountPaise)
  return (
    <View style={{ marginTop: 4 }}>
      <SumRow
        label={`Less advance received (${doc.advance.number})`}
        value={`-${view.money(doc.advance.amountPaise)}`}
        muted={muted}
      />
      <SumRow label="Balance received" value={view.money(rest)} muted={muted} />
    </View>
  )
}

/** On an invoice made in another currency: its rupee total and the rate, small, under the total. */
export function RupeeNote({ view, muted }: { view: TemplateView; muted: string }) {
  if (!view.rupeeNote) return null
  return <Text style={{ fontSize: 6.5, color: muted, marginTop: 3 }}>{view.rupeeNote}</Text>
}

/** Totals rows every template prints: taxable value, each tax, total. */
export function totalsRows(doc: PrintableDocument, view: TemplateView) {
  const t = doc.totals
  const rows: { label: string; value: string }[] = []
  if (view.fields.discount && t.discountPaise > 0) {
    rows.push({ label: 'Gross', value: view.amount(t.grossPaise) })
    rows.push({
      label: doc.discountLabel ? `Discount (${doc.discountLabel})` : 'Discount',
      value: `-${view.amount(t.discountPaise)}`,
    })
  }
  if (view.taxDocument) {
    rows.push({ label: 'Taxable value', value: view.amount(t.taxablePaise) })
    if (doc.interState) rows.push({ label: 'IGST', value: view.amount(t.igstPaise) })
    else {
      rows.push({ label: 'CGST', value: view.amount(t.cgstPaise) })
      rows.push({ label: 'SGST/UTGST', value: view.amount(t.sgstPaise) })
    }
    // One GST figure for the customer; the split above stays for the returns (Rule 46).
    rows.push({
      label: 'Total GST',
      value: view.amount(t.igstPaise + t.cgstPaise + t.sgstPaise),
    })
  }
  return rows
}

type TaxTableProps = {
  doc: PrintableDocument
  view: TemplateView
  border: string
  head: string
  muted: string
  size?: number
}

/** Rate-wise GST breakup; rule 46 asks for rate and amount of each tax. */
export function TaxTable({ doc, view, border, head, muted, size = 7 }: TaxTableProps) {
  const inter = doc.interState
  const cols = inter
    ? ['Rate', 'Taxable value', 'IGST']
    : ['Rate', 'Taxable value', 'CGST', 'SGST/UTGST', 'Total tax']
  const cell = { flex: 1, fontSize: size, textAlign: 'right' as const }
  return (
    <View style={{ borderWidth: 0.5, borderColor: border, borderRadius: 2 }}>
      <View style={{ flexDirection: 'row', backgroundColor: head, padding: 3 }}>
        {cols.map((c, i) => (
          <Text key={c} style={{ ...cell, textAlign: i === 0 ? 'left' : 'right', fontWeight: 600 }}>
            {c}
          </Text>
        ))}
      </View>
      {doc.taxSummary.map((r) => (
        <View
          key={r.ratePercent}
          style={{ flexDirection: 'row', padding: 3, borderTopWidth: 0.5, borderColor: border }}
        >
          <Text style={{ ...cell, textAlign: 'left', color: muted }}>{r.ratePercent}%</Text>
          <Text style={cell}>{view.amount(r.taxablePaise)}</Text>
          {inter ? (
            <Text style={cell}>{view.amount(r.igstPaise)}</Text>
          ) : (
            <>
              <Text style={cell}>{view.amount(r.cgstPaise)}</Text>
              <Text style={cell}>{view.amount(r.sgstPaise)}</Text>
              <Text style={cell}>{view.amount(r.cgstPaise + r.sgstPaise)}</Text>
            </>
          )}
        </View>
      ))}
    </View>
  )
}

export type Column = {
  key: string
  label: string
  width: number
  align: 'left' | 'center' | 'right'
  render: (l: PrintableDocument['lines'][number], index: number) => string
}

/** The item columns a template prints, honouring the field toggles and packing slip mode. */
export function itemColumns(doc: PrintableDocument, view: TemplateView): Column[] {
  const f = view.fields
  const cols: (Column | false)[] = [
    { key: 'n', label: '#', width: 4, align: 'left', render: (_, i) => String(i + 1) },
    {
      key: 'item',
      label: view.label('item'),
      width: 30,
      align: 'left',
      render: (l) => l.description,
    },
    f.hsn && { key: 'hsn', label: 'HSN', width: 8, align: 'left', render: (l) => l.hsn },
    {
      key: 'qty',
      label: view.label('quantity'),
      width: 6,
      align: 'center',
      render: (l) =>
        l.quantity === 0
          ? '-'
          : f.unit && !l.charge
            ? `${l.quantity} ${l.unit}`
            : String(l.quantity),
    },
    view.unitPrices && {
      key: 'price',
      label: view.label('price'),
      width: 10,
      align: 'right',
      render: (l) => (l.quantity === 0 ? '-' : view.amount(l.unitPricePaise)),
    },
    view.prices &&
      f.discount &&
      doc.totals.discountPaise > 0 && {
        key: 'disc',
        label: 'Disc.',
        width: 8,
        align: 'right',
        render: (l) => (l.discountPaise ? view.amount(l.discountPaise) : '-'),
      },
    view.prices &&
      view.taxDocument && {
        key: 'taxable',
        label: 'Taxable',
        width: 10,
        align: 'right',
        render: (l) => view.amount(l.taxablePaise),
      },
    view.prices &&
      view.taxDocument && {
        key: 'gst',
        label: doc.interState ? 'IGST' : 'CGST + SGST',
        width: 12,
        align: 'right',
        render: (l) =>
          `${view.amount(l.cgstPaise + l.sgstPaise + l.igstPaise)}\n${view.rateText(l.ratePercent)}`,
      },
    view.prices && {
      key: 'amount',
      label: view.label('amount'),
      width: 11,
      align: 'right',
      render: (l) => view.amount(l.totalPaise),
    },
  ]
  const kept = cols.filter((c): c is Column => Boolean(c))
  const sum = kept.reduce((a, c) => a + c.width, 0)
  return kept.map((c) => ({ ...c, width: (c.width / sum) * 100 }))
}
