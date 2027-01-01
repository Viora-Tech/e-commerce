'use client'

import { permissions } from '@commerce/core/permissions'
import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import LoadFailed from '@/components/states/load-failed'
import { staffContent } from '@/data/staff'
import { useCopy } from '@/hooks/use-copy'
import type { LoadFailure } from '@/hooks/use-load'
import { refreshPermissions, usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { ADMIN_REFRESH_EVENT } from '@/lib/focus-refresh'
import { isForbidden } from '@/lib/forbidden'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import type { StaffMemberRow } from './members-card'
import RolesCard, { type RoleRow } from './roles-card'

type Loaded = { roles: RoleRow[]; members: StaffMemberRow[] }

async function fetchRoles(): Promise<Loaded> {
  const [roles, members] = await Promise.all([api.staff.roles(), api.staff.members()])
  return { roles: roles as RoleRow[], members: members as StaffMemberRow[] }
}

/**
 * Settings › Staff › Roles, Shopify's Roles page (owner, 1 Dec 2026): "‹ Staff", the title with
 * Create role, then every role with its type and user count. Members get their role on the Staff
 * page; the role itself opens on its own page with Shopify's permission checkboxes.
 */
export default function RolesPage() {
  // Hooks
  const copy = useCopy(staffContent)
  const { hasPermission } = usePermissions()
  const router = useRouter()
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState<LoadFailure | false>(false)
  const [pendingDelete, setPendingDelete] = useState<RoleRow | null>(null)

  useEffect(() => {
    let live = true
    const load = () =>
      fetchRoles()
        .then((next) => {
          if (live) setData(next)
        })
        .catch((error: unknown) => {
          if (live) setFailed(isForbidden(error) ? 'no-access' : 'error')
        })
    load()
    // Coming back to the tab reads the roles again, like every server-rendered page (#1623).
    window.addEventListener(ADMIN_REFRESH_EVENT, load)
    return () => {
      live = false
      window.removeEventListener(ADMIN_REFRESH_EVENT, load)
    }
  }, [])

  // Helpers
  const reload = async () => {
    refreshPermissions()
    try {
      setData(await fetchRoles())
      setFailed(false)
    } catch {
      toast.error(copy.errors.load)
    }
  }

  // Event handlers
  const handleDelete = async () => {
    const target = pendingDelete
    if (!target) return
    setPendingDelete(null)
    try {
      await api.staff.deleteRole({ id: target.id })
      toast.success(copy.roles.deleted)
      // Cached Staff pages: the server's went with the delete, this drops the browser's.
      router.refresh()
      void reload()
    } catch (err) {
      toast.error(errorText(err, copy.errors.load))
    }
  }

  // Early returns
  if (!data) {
    return failed ? (
      <LoadFailed failed={failed} onRetry={() => void reload()} />
    ) : (
      <SectionPageSkeleton />
    )
  }

  // Render logic
  const canManage = hasPermission(permissions.STAFF_MANAGE)

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={copy.roles.heading}
        subtitle={copy.roles.intro}
        back={{ label: copy.title, href: routes.settings.staff() }}
        actions={
          canManage ? (
            <Button nativeButton={false} render={<Link href={routes.settings.newRole()} />}>
              <Plus aria-hidden="true" />
              {copy.roles.create}
            </Button>
          ) : undefined
        }
      />
      <RolesCard
        roles={data.roles}
        members={data.members}
        canManage={canManage}
        onDelete={setPendingDelete}
      />
      <ConfirmDialog
        tone="destructive"
        open={pendingDelete !== null}
        onOpenChange={() => setPendingDelete(null)}
        title={copy.roles.confirmDelete.title}
        body={
          pendingDelete?.memberCount
            ? copy.roles.confirmDelete.hasMembers(pendingDelete.memberCount)
            : copy.roles.confirmDelete.body
        }
        confirmLabel={copy.roles.confirmDelete.confirm}
        cancelLabel={copy.roles.confirmDelete.cancel}
        confirmDisabled={Boolean(pendingDelete?.memberCount)}
        onConfirm={handleDelete}
      />
    </div>
  )
}
