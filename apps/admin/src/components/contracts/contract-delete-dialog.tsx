'use client'

import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { contractPageContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'

type ContractDeleteDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  companyId: string
  contractId: string
}

/** Deletes a contract nobody signed, then goes back to its company. */
export default function ContractDeleteDialog({
  open,
  onOpenChange,
  companyId,
  contractId,
}: ContractDeleteDialogProps) {
  // Hooks
  const { actions: copy } = useCopy(contractPageContent)
  const router = useRouter()

  // Event handlers
  const handleDelete = async () => {
    try {
      await api.companyContracts.delete({ id: contractId })
      toast.success(copy.deleted)
      router.push(routes.customers.company(companyId))
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    }
  }

  // Render logic
  return (
    <ConfirmDialog
      tone="destructive"
      open={open}
      onOpenChange={onOpenChange}
      title={copy.deleteTitle}
      body={copy.deleteBody}
      confirmLabel={copy.confirmDelete}
      cancelLabel={copy.back}
      onConfirm={handleDelete}
    />
  )
}
