'use client'

import { isAbroad } from '@commerce/core/checkout-address'
import { orderRef } from '@commerce/core/draft-number'
import { CircleCheck, FileEdit, Send, Trash2, WhatsappLogo } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DraftActionsCard from '@/components/drafts/draft-actions-card'
import DraftAddressCard from '@/components/drafts/draft-address-card'
import DraftBillingCard from '@/components/drafts/draft-billing-card'
import DraftContractNote from '@/components/drafts/draft-contract-note'
import { useCountryName } from '@/components/drafts/draft-country-name'
import DraftCustomerCard from '@/components/drafts/draft-customer-card'
import {
  type DraftFormState,
  draftIncompleteBilling,
  draftMissingAddress,
  draftStoreCreditProblem,
  draftStoreCreditUsable,
  draftToForm,
  draftToPay,
  draftTotals,
  emptyDraft,
  formToDraft,
  missingAddressParts,
  patchDraft,
  savedCodeCheck,
} from '@/components/drafts/draft-form-state'
import DraftHoldCard from '@/components/drafts/draft-hold-card'
import DraftMarketNote from '@/components/drafts/draft-market-note'
import DraftProductsCard from '@/components/drafts/draft-products-card'
import DraftStoreCreditCard from '@/components/drafts/draft-store-credit-card'
import DraftTotalsCard from '@/components/drafts/draft-totals-card'
import { useDraftContract } from '@/components/drafts/use-draft-contract'
import { useDraftMarket } from '@/components/drafts/use-draft-market'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import PageBody from '@/components/layout/page-body'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import StatusChip from '@/components/layout/status-chip'
import WhatsappChatDialog from '@/components/layout/whatsapp-chat-dialog'
import SaleSourceCard from '@/components/orders/sale-source-card'
import SendMessageDialog, { type CustomMessage } from '@/components/orders/send-message-dialog'
import { draftAbroadContent } from '@/data/draft-abroad'
import { draftStoreCreditContent } from '@/data/draft-store-credit'
import { draftEditorContent, draftsContent } from '@/data/drafts'
import { whatsappChatContent } from '@/data/whatsapp-chat'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'

type Draft = NonNullable<Awaited<ReturnType<typeof api.orders.getDraft>>>

type DraftFormProps = {
  draft: Draft | null
  invoiceSent?: boolean
  /** A new draft's starting fields (a customer already picked); unsaved until Save. */
  initial?: DraftFormState | undefined
}

/** The GST already inside a saved draft's prices, when it recorded a rate. */
function draftTax(draft: Draft | null) {
  const rate = (draft?.taxBreakdown as { ratePercent?: unknown } | null)?.ratePercent
  if (!draft || draft.taxPaise <= 0 || typeof rate !== 'number') return null
  return { ratePercent: rate, taxPaise: draft.taxPaise }
}

export default function DraftForm({ draft, invoiceSent = false, initial }: DraftFormProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(draftEditorContent)
  const list = useCopy(draftsContent)
  const fmt = useFormat()
  const chatCopy = useCopy(whatsappChatContent)
  const creditCopy = useCopy(draftStoreCreditContent)
  const { actions: abroadCopy } = useCopy(draftAbroadContent)
  const countryName = useCountryName()
  const [id, setId] = useState<string | null>(draft?.id ?? null)
  // What follows the # in the title: "D12" (audit #26).
  const [number, setNumber] = useState<string | null>(draft ? orderRef(draft) : null)
  /* A customer picked before the page opened is the starting point, not an edit. */
  const [saved, setSaved] = useState<DraftFormState>(
    draft ? draftToForm(draft) : (initial ?? emptyDraft()),
  )
  const [form, setForm] = useState<DraftFormState>(saved)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [chatting, setChatting] = useState(false)
  // The picked customer's store credit balance; null until loaded (or not readable).
  const [creditBalance, setCreditBalance] = useState<number | null>(null)
  // The market the shipping country sells under (abroad: none blocks Convert and Send invoice).
  const market = useDraftMarket(
    form.address.countryCode,
    form.lines.map((l) => l.variantId),
  )

  // A draft saved on "Create draft order" stays on this page (the address is swapped in place),
  // so the tab title follows it: "Draft #D12" (audit #32).
  useEffect(() => {
    if (number !== null) document.title = copy.editTitle(number)
  }, [number, copy])
  // A new draft for a company with a signed contract starts with its terms and prices.
  const contract = useDraftContract(draft === null, form, (next) =>
    setForm((f) => patchDraft(f, next)),
  )
  const [resetKey, setResetKey] = useState(0)
  const [sent, setSent] = useState(invoiceSent)

  // Helpers
  const missingAddressHint = (f: typeof saved) => {
    const parts = missingAddressParts(f.address, f.phone).map((p) =>
      p === 'stateCode' ? copy.address.state : copy.address[p],
    )
    return parts.length
      ? copy.actions.needsAddressParts(parts.join(', '))
      : copy.actions.needsAddress
  }

  const patch = (next: Partial<DraftFormState>) => setForm((f) => patchDraft(f, next))

  const persist = async () => {
    const r = await api.orders.saveDraft({
      ...(id ? { id } : {}),
      draft: formToDraft(form),
    })
    setId(r.id)
    setSaved(form)
    if (!number) {
      const fresh = await api.orders.getDraft({ id: r.id })
      setNumber(fresh ? orderRef(fresh) : null)
      window.history.replaceState(null, '', `/orders/drafts/${r.id}`)
    }
    return r.id
  }

  // Event handlers
  const handleSave = async () => {
    setBusy('save')
    try {
      await persist()
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.saveFailed))
    } finally {
      setBusy(null)
    }
  }

  const handleSendInvoice = async (custom?: CustomMessage) => {
    if (!id) return
    setBusy('invoice')
    try {
      const r = await api.orders.sendInvoice({ id, custom })
      setSent(true)
      toast.success(copy.actions.invoiceSent(r.sentTo))
    } catch (err) {
      toast.error(errorText(err, copy.actions.invoiceFailed))
    } finally {
      setBusy(null)
    }
  }

  const handleConvert = async () => {
    if (!id) return
    setBusy('convert')
    try {
      await api.orders.convertDraft({ id, paymentMethod: form.paymentMethod })
      toast.success(copy.actions.converted)
      router.push(routes.orders.detail(id))
    } catch (err) {
      toast.error(errorText(err, copy.actions.convertFailed))
      setBusy(null)
    }
  }

  /** A draft never saved has nothing to go back to: leave for where it was started from. */
  const handleDiscard = () => {
    if (!id) {
      router.push(
        initial?.customerId ? routes.customers.detail(initial.customerId) : routes.orders.drafts(),
      )
      return
    }
    setForm(saved)
    setResetKey((k) => k + 1)
  }

  const handleDelete = async () => {
    if (!id) return
    setBusy('delete')
    try {
      await api.orders.deleteDraft({ id })
      toast.success(copy.actions.deleted)
      router.push(routes.orders.drafts())
    } catch (err) {
      toast.error(errorText(err, copy.actions.deleteFailed))
      setBusy(null)
      throw err
    }
  }

  // Render logic
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)
  // The bill as typed (a code still being re-checked counts as last saved); the server checks
  // the store credit against its own total on save and on convert.
  const { totalPaise } = draftTotals(
    form,
    form.discountCode === saved.discountCode ? savedCodeCheck(draft) : null,
  )
  const creditProblem = draftStoreCreditProblem(form, totalPaise)
  const creditPaise = draftStoreCreditUsable(form.storeCreditPaise, creditBalance)
  const paidByCredit = creditPaise > 0 && draftToPay(totalPaise, creditPaise) === 0
  // Abroad, as checkout: a market must sell there, its catalog's products only, never COD.
  const marketHint = market?.blocked
    ? abroadCopy.noMarket(countryName(market.country))
    : market?.unsoldVariantIds.length
      ? abroadCopy.notSold
      : isAbroad(form.address.countryCode) && form.paymentMethod === 'cod'
        ? abroadCopy.codAbroad
        : null
  // Why Convert is off, shown on the button and in the Actions card; core refuses the same.
  const convertHint = creditProblem
    ? creditCopy.problems[creditProblem]
    : marketHint
      ? marketHint
      : !id || dirty
        ? copy.actions.saveFirst
        : draftMissingAddress(saved)
          ? missingAddressHint(saved)
          : draftIncompleteBilling(saved)
            ? copy.actions.needsBilling
            : form.paymentTerms === 'fixed' && !form.paymentDueDate
              ? copy.terms.needsDate
              : null
  const convertButton = (
    <Button
      disabled={busy !== null || convertHint !== null}
      onClick={handleConvert}
      loading={busy === 'convert'}
    >
      <CircleCheck aria-hidden="true" />
      {copy.actions.convert}
    </Button>
  )
  const itemCount = form.lines.reduce((sum, l) => sum + l.quantity, 0)
  const who = form.customerName || form.email
  const subtitle = [
    who ? copy.subtitle.for(who) : null,
    itemCount > 0 ? copy.subtitle.items(itemCount) : null,
    draft ? copy.subtitle.created(fmt.date(draft.placedAt)) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    /* Centred at 75rem like the order and abandoned checkout pages (owner, 18 Nov 2026). */
    <PageBody width="detail">
      <SaveBar
        open={dirty}
        message={copy.unsaved}
        saveLabel={copy.save}
        discardLabel={copy.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy === 'save'}
      />
      <PageHeader
        title={number ? copy.editTitle(number) : copy.newTitle}
        subtitle={subtitle}
        actions={
          <>
            <Button
              variant="outline"
              disabled={!id || dirty || busy !== null || paidByCredit || market?.blocked === true}
              title={
                paidByCredit
                  ? creditCopy.nothingToInvoice
                  : market?.blocked
                    ? (marketHint ?? undefined)
                    : undefined
              }
              onClick={() => setReviewing(true)}
            >
              <Send aria-hidden="true" />
              {copy.actions.sendInvoice}
            </Button>
            {convertHint ? (
              // A disabled button gets no pointer events, so the tip hangs on a wrapper.
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  {convertButton}
                </TooltipTrigger>
                <TooltipContent>{convertHint}</TooltipContent>
              </Tooltip>
            ) : (
              convertButton
            )}
            {/* Deleting a saved draft also drops any unsaved edits, so it never waits on Save. */}
            <ActionMenu
              label={copy.actions.more}
              variant="outline"
              size="md"
              disabled={busy !== null}
              items={[
                {
                  label: chatCopy.action,
                  icon: WhatsappLogo,
                  hidden: !id || dirty || !saved.phone.trim(),
                  onSelect: () => setChatting(true),
                },
                {
                  label: copy.actions.delete,
                  icon: Trash2,
                  destructive: true,
                  hidden: !id,
                  onSelect: () => setConfirmDelete(true),
                },
              ]}
            />
          </>
        }
        badges={
          number ? (
            <StatusChip tone={sent ? 'attention' : 'info'}>
              {sent ? list.status.invoiceSent : list.status.open}
            </StatusChip>
          ) : null
        }
        back={{ label: list.title, href: routes.orders.drafts() }}
        lead={{ kind: 'icon', node: <FileEdit aria-hidden="true" /> }}
      />
      <PageColumns
        main={
          <>
            <DraftProductsCard lines={form.lines} onChange={(lines) => patch({ lines })} />
            <DraftTotalsCard
              key={resetKey}
              form={form}
              tax={draftTax(draft)}
              savedCheck={savedCodeCheck(draft)}
              onChange={patch}
              creditBalancePaise={creditBalance}
            />
            <DataCard title={copy.note.heading} bodyClassName="flex flex-col gap-3">
              <Textarea
                value={form.note}
                onChange={(e) => patch({ note: e.target.value })}
                placeholder={copy.note.placeholder}
                rows={3}
              />
            </DataCard>
          </>
        }
        side={
          <>
            <DraftCustomerCard form={form} onChange={patch} />
            {contract ? <DraftContractNote contract={contract} /> : null}
            <DraftStoreCreditCard
              customerId={form.customerId}
              totalPaise={totalPaise}
              storeCreditPaise={form.storeCreditPaise}
              problem={creditProblem}
              onChange={(storeCreditPaise) => patch({ storeCreditPaise })}
              onBalance={setCreditBalance}
            />
            <DraftAddressCard
              address={form.address}
              onChange={(address) => patch({ address })}
              countries={market?.countries ?? ['IN']}
              market={<DraftMarketNote info={market} totalPaise={totalPaise} />}
            />
            <DraftBillingCard
              form={form}
              onChange={patch}
              countries={market?.countries ?? ['IN']}
            />
            <DraftActionsCard
              hint={convertHint}
              paymentMethod={form.paymentMethod}
              onPaymentMethod={(paymentMethod) => patch({ paymentMethod })}
              paymentTerms={form.paymentTerms}
              paymentDueDate={form.paymentDueDate}
              onTerms={patch}
            />
            <DraftHoldCard
              draftId={id}
              dirty={dirty}
              heldUntil={draft?.reservedUntil ? new Date(draft.reservedUntil) : null}
            />
            {/* Staff made it in the admin: who, from the activity log. */}
            {draft ? (
              <SaleSourceCard
                attribution={draft.attribution}
                staffDraft={{ createdBy: draft.createdBy }}
              />
            ) : null}
          </>
        }
      />
      <SendMessageDialog
        orderId={reviewing ? id : null}
        template="draft_invoice"
        onSend={handleSendInvoice}
        onClose={() => setReviewing(false)}
      />
      <WhatsappChatDialog
        open={chatting && id !== null}
        kind="order"
        id={id ?? ''}
        onClose={() => setChatting(false)}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={copy.actions.deleteTitle}
        body={copy.actions.deleteBody}
        confirmLabel={copy.actions.delete}
        cancelLabel={copy.actions.cancel}
        tone="destructive"
        onConfirm={handleDelete}
      />
    </PageBody>
  )
}
