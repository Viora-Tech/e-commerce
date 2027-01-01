'use client'

import { Download, RefreshCw, Trash2, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import { saveFile } from '@/components/apps/gst-invoices/save-file'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { contractPageContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import ContractDeleteDialog from './contract-delete-dialog'
import type { ContractDetail } from './contract-types'

type ContractActionsProps = { contract: ContractDetail }

/** A signed contract can only be downloaded; a sent one gets a new link, loses it or is deleted. */
export default function ContractActions({ contract }: ContractActionsProps) {
  // Hooks
  const { actions: copy } = useCopy(contractPageContent)
  const router = useRouter()
  const [asking, setAsking] = useState<'resend' | 'cancel' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleDownload = async () => {
    setBusy(true)
    try {
      saveFile(await api.companyContracts.pdf({ id: contract.id }))
    } catch (err) {
      toast.error(errorText(err, copy.downloadFailed))
    } finally {
      setBusy(false)
    }
  }

  const handleConfirm = async () => {
    setBusy(true)
    try {
      if (asking === 'resend') {
        const r = await api.companyContracts.send({ id: contract.id })
        toast.success(copy.resent(r.sentTo))
      } else {
        await api.companyContracts.cancelLink({ id: contract.id })
        toast.success(copy.cancelled)
      }
      setAsking(null)
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const resend = asking === 'resend'
  const email = contract.signer?.email || contract.sentToEmail || ''

  return (
    <>
      {contract.status === 'signed' ? (
        <Button loading={busy} onClick={handleDownload}>
          <Download aria-hidden="true" />
          {copy.download}
        </Button>
      ) : (
        <ActionMenu
          label={copy.more}
          trigger="button"
          items={[
            { label: copy.resend, icon: RefreshCw, onSelect: () => setAsking('resend') },
            {
              label: copy.cancelLink,
              icon: X,
              destructive: true,
              onSelect: () => setAsking('cancel'),
            },
            {
              label: copy.delete,
              icon: Trash2,
              destructive: true,
              onSelect: () => setAsking('delete'),
            },
          ]}
        />
      )}
      <ConfirmDialog
        tone={resend ? 'default' : 'destructive'}
        open={asking === 'resend' || asking === 'cancel'}
        onOpenChange={(open) => !open && setAsking(null)}
        title={resend ? copy.resendTitle : copy.cancelTitle}
        body={resend ? copy.resendBody(email) : copy.cancelBody}
        confirmLabel={resend ? copy.confirmResend : copy.confirmCancel}
        cancelLabel={copy.back}
        busy={busy}
        onConfirm={handleConfirm}
      />
      <ContractDeleteDialog
        open={asking === 'delete'}
        onOpenChange={(open) => !open && setAsking(null)}
        companyId={contract.companyId}
        contractId={contract.id}
      />
    </>
  )
}
