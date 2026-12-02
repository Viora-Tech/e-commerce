import { formatCurrencyMinor } from '@commerce/money'
import type { IntlBankDetails, ManualInstructions } from '@commerce/payments'
import { toDataURL } from 'qrcode'
import { manualPaymentContent as content, UPI_QR_SIZE } from '@/data/checkout'

type ManualPaymentInstructionsProps = {
  instructions: ManualInstructions
  amountLabel: string
}

/** label, value, render value in monospace */
type BankRow = [string, string, boolean]

/** A transfer abroad's rows; blank optional rows are left out. */
function intlBankRows(a: IntlBankDetails, amount: string, reference: string): BankRow[] {
  const r = content.intlBank.rows
  const rows: [string, string | undefined, boolean][] = [
    [r.amount, amount, false],
    [r.bankName, a.bankName, false],
    [r.accountHolder, a.accountHolder, false],
    [r.accountNumber, a.accountNumber, true],
    [r.routingCode, a.routingCode, true],
    [r.swift, a.swift, true],
    [r.reference, reference, true],
  ]
  return rows.flatMap(([label, value, mono]) => (value ? [[label, value, mono] as BankRow] : []))
}

/** Server component: the QR is rendered to a data URI here, nothing runs in the browser. */
export default async function ManualPaymentInstructions({
  instructions,
  amountLabel,
}: ManualPaymentInstructionsProps) {
  const { upi, bank, intlBank, reference, note } = instructions
  // Abroad the amount is the one to send, in the account's currency, not rupees.
  const amount = instructions.amount
    ? formatCurrencyMinor(instructions.amount.amountMinor, instructions.amount.currency)
    : amountLabel
  const intlRows: BankRow[] = intlBank ? intlBankRows(intlBank, amount, reference) : []
  const qr = upi ? await toDataURL(upi.deepLink, { margin: 1, width: UPI_QR_SIZE }) : null
  const bankRows: BankRow[] = bank
    ? [
        [content.bank.rows.bankName, bank.bankName, false],
        [content.bank.rows.accountName, bank.accountName, false],
        [content.bank.rows.accountNumber, bank.accountNumber, true],
        [content.bank.rows.ifsc, bank.ifsc, true],
        [content.bank.rows.reference, reference, true],
      ]
    : []

  return (
    <div className="manual-pay">
      <p className="text-body">{content.intro(amount, reference)}</p>
      <div className="manual-pay__grid">
        {upi ? (
          <div className="manual-pay__card">
            <h3 className="h4">{content.upi.title}</h3>
            {qr ? (
              // biome-ignore lint/performance/noImgElement: inline data URI, nothing to optimise.
              <img
                className="manual-pay__qr"
                src={qr}
                alt={content.upi.qrAlt(upi.id)}
                width={UPI_QR_SIZE}
                height={UPI_QR_SIZE}
              />
            ) : null}
            <p className="text-small">
              <span className="text-caption">{content.upi.idLabel}</span>
              <br />
              <code>{upi.id}</code>
            </p>
            <a href={upi.deepLink} className="btn btn--primary btn--small manual-pay__open">
              {content.upi.open}
            </a>
          </div>
        ) : null}
        {bank ? (
          <div className="manual-pay__card">
            <h3 className="h4">{content.bank.heading}</h3>
            <dl className="manual-pay__bank">
              {bankRows.map(([label, value, mono]) => (
                <Row key={label} label={label} value={value} mono={mono} />
              ))}
            </dl>
          </div>
        ) : null}
        {intlBank ? (
          <div className="manual-pay__card">
            <h3 className="h4">{content.intlBank.heading(intlBank.currency)}</h3>
            <dl className="manual-pay__bank">
              {intlRows.map(([label, value, mono]) => (
                <Row key={label} label={label} value={value} mono={mono} />
              ))}
            </dl>
          </div>
        ) : null}
      </div>
      {note ? <p className="text-small manual-pay__note">{note}</p> : null}
    </div>
  )
}

function Row({ label, value, mono }: { label: string; value: string; mono: boolean }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{mono ? <code>{value}</code> : value}</dd>
    </>
  )
}
