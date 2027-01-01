'use client'

import { Building2, Pencil, Trash2 } from '@commerce/ui/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import IconBadge from '@/components/layout/icon-badge'
import PageHeader from '@/components/layout/page-header'
import { TILE } from '@/components/status/tile-tone'
import { companyPageContent } from '@/data/companies'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDate } from '@/lib/format-date'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import type { CompanyDetail } from './company-types'

type CompanyHeaderProps = {
  company: CompanyDetail
  /** False for a company with a signed contract, which is kept with it. */
  canDelete: boolean
  onEdit: () => void
}

/** Back link, the company tile and name, since when, and More actions (edit, delete). */
export default function CompanyHeader({ company, canDelete, onEdit }: CompanyHeaderProps) {
  // Hooks
  const copy = useCopy(companyPageContent)
  const locale = useLocale()
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleDelete = async () => {
    setBusy(true)
    try {
      await api.companies.delete({ id: company.id })
      toast.success(copy.actions.deleted)
      router.push(routes.customers.companies())
    } catch (err) {
      toast.error(errorText(err, copy.actions.failed))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <>
      <PageHeader
        title={company.name}
        summary={copy.since(formatDate(company.createdAt, locale))}
        back={{ label: copy.back, href: routes.customers.companies() }}
        lead={{ kind: 'tile', node: <IconBadge icon={Building2} tone={TILE.customers} /> }}
        actions={
          <ActionMenu
            label={copy.actions.more}
            trigger="button"
            items={[
              { label: copy.actions.edit, icon: Pencil, onSelect: onEdit },
              {
                label: copy.actions.delete,
                icon: Trash2,
                destructive: true,
                hidden: !canDelete,
                onSelect: () => setConfirming(true),
              },
            ]}
          />
        }
      />
      <ConfirmDialog
        tone="destructive"
        open={confirming}
        onOpenChange={setConfirming}
        title={copy.actions.deleteHeading}
        body={copy.actions.deleteBody}
        confirmLabel={copy.actions.confirm}
        cancelLabel={copy.actions.cancel}
        busy={busy}
        onConfirm={handleDelete}
      />
    </>
  )
}
