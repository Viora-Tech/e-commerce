'use client'

import { formatGiftCardCode, generateGiftCardCode } from '@commerce/core/gift-cards'
import { parseRupees } from '@commerce/money'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { useState } from 'react'
import { toast } from 'sonner'
import CustomerPicker, { type PickedCustomer } from '@/components/customers/customer-picker'
import MoneyInput from '@/components/fields/money-input'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import ProoflyPageBody from '@/components/layout/proofly-page-body'
import SaveBar from '@/components/layout/save-bar'
import SectionHead from '@/components/layout/section-head'
import { giftCardExpiryContent, giftCardIssueContent } from '@/data/gift-cards'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import CodeRevealDialog, { type IssuedCard } from './code-reveal-dialog'
import ExpiryPicker from './expiry-picker'
import NotesSection from './notes-section'
import SideSection from './side-section'

type IssueGiftCardFormProps = {
  /** Today in the store's time zone (YYYY-MM-DD), the earliest expiry allowed. */
  today: string
}

/** The gift card email in Settings → Notifications, opened by "Preview email". */
const EMAIL_TEMPLATE = 'gift_card_issued'

/** Rupees typed in the field to whole paise; null when it is not a positive amount. */
function positivePaise(text: string): number | null {
  const paise = parseRupees(text)
  return paise && paise > 0 ? paise : null
}

/**
 * Shopify's "Create gift card": a "Gift card details" card with the prefilled code, the
 * initial value beside the expiry pill and, once a customer with an email is picked, "Email
 * the gift card now". The right column holds Customer and Notes; the save bar shows from the
 * start, as on Shopify.
 */
export default function IssueGiftCardForm({ today }: IssueGiftCardFormProps) {
  // Hooks
  const copy = useCopy(giftCardIssueContent)
  const expiryCopy = useCopy(giftCardExpiryContent)
  const router = useRouter()
  const [code, setCode] = useState(() => formatGiftCardCode(generateGiftCardCode()))
  const [value, setValue] = useState('10')
  const [expiresOn, setExpiresOn] = useState('')
  const [customer, setCustomer] = useState<PickedCustomer | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [send, setSend] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issued, setIssued] = useState<IssuedCard | null>(null)

  // Event handlers
  const handleSave = async () => {
    const valuePaise = positivePaise(value)
    if (!valuePaise || busy || issued) return
    setBusy(true)
    try {
      const r = await api.giftCards.issue({
        valuePaise,
        code: code.trim() || undefined,
        expiresOn: expiresOn || null,
        customerId: customer?.id ?? null,
        note,
        send: send && Boolean(customer?.email),
      })
      setIssued(r)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleCustomer = (next: PickedCustomer | null) => {
    setCustomer(next)
    if (!next?.email) setSend(false)
  }

  // Render logic
  const valuePaise = positivePaise(value)

  return (
    <ProoflyPageBody>
      <SaveBar
        open={issued === null}
        message={copy.unsaved}
        saveLabel={copy.save}
        discardLabel={copy.discard}
        saving={busy}
        onSave={handleSave}
        onDiscard={() => router.push(routes.products.giftCards())}
      />
      <PageHeader
        title={copy.heading}
        back={{ label: copy.breadcrumb, href: routes.products.giftCards() }}
      />
      <PageColumns
        main={
          <div className="flex flex-col gap-3">
            <SectionHead title={copy.details} />
            <DataCard>
              <div className="flex flex-col gap-4">
                <Field>
                  <FieldLabel htmlFor="gc-code">{copy.code}</FieldLabel>
                  <Input
                    id="gc-code"
                    value={code}
                    maxLength={24}
                    className="font-mono"
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    autoComplete="off"
                  />
                  <FieldDescription>{copy.codeHelp}</FieldDescription>
                </Field>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="gc-value">{copy.value}</FieldLabel>
                    <MoneyInput
                      id="gc-value"
                      value={value}
                      onChange={setValue}
                      invalid={!valuePaise}
                    />
                    {valuePaise ? null : <FieldDescription>{copy.valueInvalid}</FieldDescription>}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="gc-expiry">{copy.expiry}</FieldLabel>
                    <ExpiryPicker
                      id="gc-expiry"
                      value={expiresOn}
                      onChange={setExpiresOn}
                      today={today}
                    />
                    <FieldDescription>{expiryCopy.help}</FieldDescription>
                  </Field>
                </div>
                {customer?.email ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="gc-send"
                        checked={send}
                        onCheckedChange={(v) => setSend(Boolean(v))}
                      />
                      <Label htmlFor="gc-send" className="text-body font-normal">
                        {copy.send}
                      </Label>
                    </div>
                    <Link
                      href={routes.settings.notification(EMAIL_TEMPLATE)}
                      target="_blank"
                      className="text-body text-link hover:underline"
                    >
                      {copy.preview}
                    </Link>
                  </div>
                ) : null}
              </div>
            </DataCard>
          </div>
        }
        side={
          <div className="flex flex-col gap-4">
            <SideSection title={copy.customer}>
              <CustomerPicker mode="dropdown" value={customer} onChange={handleCustomer} />
            </SideSection>
            <NotesSection note={note} onSave={setNote} />
          </div>
        }
      />
      <CodeRevealDialog
        issued={issued}
        onDone={(id) => router.push(routes.products.giftCard(id))}
      />
    </ProoflyPageBody>
  )
}
