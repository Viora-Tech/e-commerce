'use client'

import { type ContractSnapshot, isExampleText } from '@commerce/core/contracts'
import { Send, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import LeaveGuard from '@/components/layout/leave-guard'
import NoticeBar from '@/components/layout/notice-bar'
import PageHeader from '@/components/layout/page-header'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import StatusLabel from '@/components/status/status-label'
import { contractFormContent, contractPageContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { todayKey } from '@/lib/format-date'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import ContractChangeCard from './contract-change-card'
import ContractDeleteDialog from './contract-delete-dialog'
import ContractDraftOrderCard from './contract-draft-order-card'
import {
  type ContractFormValues,
  contractPayload,
  contractProblem,
  newContractForm,
  savedContractForm,
} from './contract-form-state'
import ContractGetsCard from './contract-gets-card'
import ContractPricesCard from './contract-prices-card'
import ContractSignerCard from './contract-signer-card'
import ContractSnapshotDialog from './contract-snapshot-dialog'
import ContractTextCard from './contract-text-card'
import type { ContractDetail, ContractOptions } from './contract-types'

type ContractFormProps = {
  options: ContractOptions
  /** A saved draft to go on with; a new contract without it. */
  contract?: ContractDetail | undefined
}

/** New contract, or a saved draft: the text, prices and payment, a draft order, who signs. */
export default function ContractForm({ options, contract }: ContractFormProps) {
  // Hooks
  const copy = useCopy(contractFormContent)
  const { actions } = useCopy(contractPageContent)
  const router = useRouter()
  const [id, setId] = useState(contract?.id)
  const [saved, setSaved] = useState<ContractFormValues>(() =>
    contract ? savedContractForm(contract) : newContractForm(options, todayKey()),
  )
  const [form, setForm] = useState(saved)
  const [busy, setBusy] = useState<'save' | 'preview' | 'send' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [preview, setPreview] = useState<ContractSnapshot | null>(null)

  // Helpers
  const patch = (next: Partial<ContractFormValues>) => setForm((f) => ({ ...f, ...next }))
  const blocked = (to: 'save' | 'send') => {
    const problem = contractProblem(form, to)
    if (problem) toast.error(copy.problems[problem])
    return problem !== null
  }
  const persist = async () => {
    const r = await api.companyContracts.save({
      ...(id ? { id } : {}),
      contract: contractPayload(options.company.id, form),
    })
    setId(r.id)
    setSaved(form)
    return r.id
  }

  // Event handlers
  const handleSave = async () => {
    if (blocked('save')) return
    setBusy('save')
    try {
      const contractId = await persist()
      toast.success(copy.saved)
      // The first save gives the contract its own address.
      if (!contract) router.replace(routes.customers.contract(options.company.id, contractId))
    } catch (err) {
      toast.error(errorText(err, copy.saveFailed))
    } finally {
      setBusy(null)
    }
  }

  const handlePreview = async () => {
    if (blocked('save')) return
    setBusy('preview')
    try {
      setPreview(await api.companyContracts.preview(contractPayload(options.company.id, form)))
    } catch (err) {
      toast.error(errorText(err, copy.preview.failed))
    } finally {
      setBusy(null)
    }
  }

  const handleSend = async () => {
    setBusy('send')
    try {
      const contractId = await persist()
      const r = await api.companyContracts.send({ id: contractId })
      toast.success(copy.sent(r.sentTo))
      if (contract) router.refresh()
      else router.replace(routes.customers.contract(options.company.id, contractId))
      setConfirming(false)
    } catch (err) {
      toast.error(errorText(err, copy.sendFailed))
    } finally {
      setBusy(null)
    }
  }

  const handleAskSend = () => {
    if (!blocked('send')) setConfirming(true)
  }

  // Render logic
  const signer = options.contacts.find((c) => c.id === form.signerCustomerId)
  const draftOrder = options.draftOrders.find((o) => o.id === form.draftOrderId)
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)

  return (
    <ProoflyDetailPage
      header={
        <PageHeader
          title={id ? saved.name : copy.title}
          summary={copy.summary}
          back={{ label: options.company.name, href: routes.customers.company(options.company.id) }}
          badges={id ? <StatusLabel kind="contract" value="draft" variant="soft" /> : null}
          actions={
            <>
              {id ? (
                <ActionMenu
                  label={copy.more}
                  trigger="button"
                  items={[
                    {
                      label: actions.delete,
                      icon: Trash2,
                      destructive: true,
                      onSelect: () => setDeleting(true),
                    },
                  ]}
                />
              ) : null}
              <Button
                variant="outline"
                loading={busy === 'save'}
                disabled={busy !== null}
                onClick={handleSave}
              >
                {copy.saveDraft}
              </Button>
              <Button disabled={busy !== null || signer?.email === null} onClick={handleAskSend}>
                <Send aria-hidden="true" />
                {copy.send}
              </Button>
            </>
          }
        />
      }
      main={
        <>
          {contract ? <ContractChangeCard contract={contract} /> : null}
          <ContractTextCard form={form} options={options} onChange={patch} />
          <ContractPricesCard form={form} options={options} onChange={patch} />
          <ContractDraftOrderCard
            draftOrderId={form.draftOrderId}
            orders={options.draftOrders}
            onChange={(draftOrderId) => patch({ draftOrderId })}
          />
        </>
      }
      side={
        <>
          <ContractSignerCard form={form} contacts={options.contacts} onChange={patch} />
          <ContractGetsCard
            hasPrices={form.catalogId !== ''}
            paymentTerms={form.paymentTerms}
            draftOrderRef={draftOrder?.ref ?? null}
            busy={busy === 'preview'}
            onPreview={handlePreview}
          />
        </>
      }
    >
      <LeaveGuard when={dirty && busy === null} />
      <ContractSnapshotDialog snapshot={preview} onClose={() => setPreview(null)} />
      <ConfirmDialog
        tone="default"
        open={confirming}
        onOpenChange={setConfirming}
        title={copy.confirm.title(signer?.name || signer?.email || '')}
        body={copy.confirm.body(signer?.email ?? '', form.linkDays)}
        confirmLabel={copy.confirm.send}
        cancelLabel={copy.confirm.cancel}
        busy={busy === 'send'}
        onConfirm={handleSend}
      >
        {isExampleText(form.body) ? <NoticeBar>{copy.confirm.example}</NoticeBar> : null}
      </ConfirmDialog>
      {id ? (
        <ContractDeleteDialog
          open={deleting}
          onOpenChange={setDeleting}
          companyId={options.company.id}
          contractId={id}
        />
      ) : null}
    </ProoflyDetailPage>
  )
}
