import {
  type ContractSnapshot,
  contractBlocks,
  contractDay,
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  type Signature,
  signaturePath,
} from '@commerce/core/contracts'
import { formatMoney } from '@commerce/money'
import { Document, type DocumentProps, Page, Path, Svg, Text, View } from '@react-pdf/renderer'
import type { ReactElement } from 'react'

/**
 * A company contract on paper: the frozen copy the company read, its price list and draft order,
 * and, once signed, the typed name, the drawn signature, the time, the internet address and the
 * device. Everything is printed as plain text, and the signature as a path written from numbers.
 */
export type ContractSheet = {
  snapshot: ContractSnapshot
  /** The SHA-256 of the copy, printed so a paper copy can be matched to the stored one. */
  sha256: string | null
  signed: {
    name: string
    signature: Signature
    /** "18 Dec 2026, 3:45 pm", in the store's time zone. */
    atLabel: string
    ip: string | null
    device: string | null
  } | null
}

const INK = '#18181b'
const MUTED = '#71717a'
const RULE = '#d4d4d8'

/** Payment terms as a line of the summary. */
function paymentLabel(terms: string): string {
  if (terms === 'receipt') return 'When the invoice is received'
  if (terms === 'fulfillment') return 'When the goods are sent'
  const days = /^net_(\d+)$/.exec(terms)?.[1]
  return days ? `Within ${days} days of the invoice` : 'As agreed'
}

type Cell = { text: string; width: string; right?: boolean }

function Row({ cells, head }: { cells: Cell[]; head?: boolean }) {
  return (
    <View
      wrap={false}
      style={{
        flexDirection: 'row',
        paddingVertical: 5,
        borderBottomWidth: 0.5,
        borderColor: RULE,
      }}
    >
      {cells.map((c) => (
        <Text
          key={c.width + c.text}
          style={{
            width: c.width,
            paddingRight: c.right ? 0 : 8,
            textAlign: c.right ? 'right' : 'left',
            color: head ? MUTED : INK,
          }}
        >
          {c.text}
        </Text>
      ))}
    </View>
  )
}

function Heading({ children }: { children: string }) {
  return (
    <Text style={{ fontSize: 11, fontWeight: 600, marginTop: 18, marginBottom: 6 }}>
      {children}
    </Text>
  )
}

const itemName = (l: { title: string; variantTitle: string | null }) =>
  [l.title, l.variantTitle].filter(Boolean).join(' / ')

export default function ContractPdf({
  sheet,
  fontFamily,
}: {
  sheet: ContractSheet
  fontFamily: string[]
}) {
  const { snapshot: s, signed } = sheet
  const summary = [
    { label: 'Between', value: `${s.storeName} and ${s.companyName}` },
    { label: 'Payment', value: paymentLabel(s.paymentTerms) },
    ...(s.priceList ? [{ label: 'Prices', value: s.priceList.name }] : []),
    ...(s.draftOrder ? [{ label: 'Order', value: `Draft order #${s.draftOrder.ref}` }] : []),
    { label: 'Starts', value: contractDay(s.startsOn) },
    { label: 'Ends', value: s.endsOn ? contractDay(s.endsOn) : 'No end date' },
  ]
  const proof = signed
    ? [
        { label: 'Signed by', value: signed.name },
        { label: 'For', value: s.companyName },
        { label: 'Signed on', value: signed.atLabel },
        { label: 'Agreed', value: 'Ticked "I have read this contract and agree to it"' },
        ...(signed.ip ? [{ label: 'Internet address', value: signed.ip }] : []),
        ...(signed.device ? [{ label: 'Device', value: signed.device }] : []),
      ]
    : []

  return (
    <Document title={s.name} author={s.storeName} creator={s.storeName} producer="Commerce">
      <Page
        size="A4"
        style={{
          paddingTop: 48,
          paddingBottom: 56,
          paddingHorizontal: 52,
          fontSize: 9,
          lineHeight: 1.45,
          fontFamily,
          color: INK,
        }}
      >
        <Text style={{ fontSize: 20, lineHeight: 1.2, fontWeight: 600, marginBottom: 14 }}>
          {s.name}
        </Text>
        {summary.map((m) => (
          <View key={m.label} style={{ flexDirection: 'row', marginBottom: 2 }}>
            <Text style={{ width: 80, color: MUTED }}>{m.label}</Text>
            <Text style={{ flex: 1 }}>{m.value}</Text>
          </View>
        ))}
        <View style={{ borderBottomWidth: 0.5, borderColor: RULE, marginTop: 12 }} />

        {contractBlocks(s.text).map((b) =>
          b.kind === 'heading' ? (
            <Heading key={b.key}>{b.text}</Heading>
          ) : (
            <Text key={b.key} style={{ marginTop: 6 }}>
              {b.text}
            </Text>
          ),
        )}

        {signed ? (
          <View wrap={false} style={{ marginTop: 26 }}>
            <Text style={{ fontSize: 11, fontWeight: 600, marginBottom: 6 }}>Signature</Text>
            <View style={{ width: 240, borderBottomWidth: 0.5, borderColor: INK, marginBottom: 8 }}>
              <Svg width={240} height={80} viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}>
                <Path
                  d={signaturePath(signed.signature)}
                  stroke={INK}
                  strokeWidth={4}
                  strokeLinecap="round"
                  fill="none"
                />
              </Svg>
            </View>
            {proof.map((p) => (
              <View key={p.label} style={{ flexDirection: 'row', marginBottom: 2 }}>
                <Text style={{ width: 80, color: MUTED }}>{p.label}</Text>
                <Text style={{ flex: 1 }}>{p.value}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={{ marginTop: 24, color: MUTED }}>Not signed yet. This copy is to read.</Text>
        )}

        {s.priceList ? (
          <View break={s.priceList.prices.length > 12}>
            <Heading>{`Price list: ${s.priceList.name}`}</Heading>
            <Row
              head
              cells={[
                { text: 'Product', width: '60%' },
                { text: 'SKU', width: '22%' },
                { text: 'Price', width: '18%', right: true },
              ]}
            />
            {s.priceList.prices.map((p) => (
              <Row
                key={p.variantId}
                cells={[
                  { text: itemName(p), width: '60%' },
                  { text: p.sku ?? '', width: '22%' },
                  { text: formatMoney(p.pricePaise), width: '18%', right: true },
                ]}
              />
            ))}
          </View>
        ) : null}

        {s.draftOrder ? (
          <View wrap={s.draftOrder.lines.length > 15}>
            <Heading>{`Draft order #${s.draftOrder.ref}`}</Heading>
            <Row
              head
              cells={[
                { text: 'Product', width: '60%' },
                { text: 'Qty', width: '12%' },
                { text: 'Amount', width: '28%', right: true },
              ]}
            />
            {s.draftOrder.lines.map((l) => (
              <Row
                key={l.n}
                cells={[
                  { text: itemName(l), width: '60%' },
                  { text: String(l.quantity), width: '12%' },
                  { text: formatMoney(l.quantity * l.unitPricePaise), width: '28%', right: true },
                ]}
              />
            ))}
            <Row
              cells={[
                { text: 'Total', width: '72%' },
                { text: formatMoney(s.draftOrder.totalPaise), width: '28%', right: true },
              ]}
            />
          </View>
        ) : null}

        <Text
          fixed
          style={{
            position: 'absolute',
            left: 52,
            right: 52,
            top: 806,
            lineHeight: 1,
            fontSize: 6.5,
            color: MUTED,
          }}
          render={({ pageNumber, totalPages }) =>
            [sheet.sha256 ? `Copy ${sheet.sha256}` : '', `Page ${pageNumber} of ${totalPages}`]
              .filter(Boolean)
              .join('   ·   ')
          }
        />
      </Page>
    </Document>
  )
}

/** Every word on the sheet, to pick fonts that can print them. */
export const contractSheetText = ({ snapshot: s, signed }: ContractSheet): string =>
  [
    s.name,
    s.storeName,
    s.companyName,
    s.text,
    signed?.name,
    s.priceList?.name,
    ...(s.priceList?.prices ?? []).map(itemName),
    ...(s.draftOrder?.lines ?? []).map(itemName),
  ]
    .filter(Boolean)
    .join(' ')

/** The react-pdf <Document> for `renderToBuffer`. Fonts must already be registered. */
export function contractElement(
  sheet: ContractSheet,
  fontFamily: string[],
): ReactElement<DocumentProps> {
  return <ContractPdf sheet={sheet} fontFamily={fontFamily} />
}
