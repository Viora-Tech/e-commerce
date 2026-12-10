'use client'

import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import SettingsTable from '@/components/settings/settings-table'
import SettingsTableCell from '@/components/settings/settings-table-cell'
import SettingsTableRow from '@/components/settings/settings-table-row'
import { staffContent } from '@/data/staff'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { StaffMemberRow } from './members-card'
import type { EditableRole } from './role-editor'

export type RoleRow = EditableRole & { slug: string; memberCount: number }

type RolesCardProps = {
  roles: RoleRow[]
  /** The Staff page's member list: each role's user count comes from it. */
  members: StaffMemberRow[]
  canManage: boolean
  onDelete: (role: RoleRow) => void
}

/**
 * Shopify's Roles list (owner, 1 Dec 2026): Name, Type (built in or custom, our version of
 * Shopify's Category) and Users, the whole row opening the role. A custom role nobody else needs
 * can be deleted from its row. Role pages are never prefetched, so a role always opens as it is
 * saved now (#1623).
 */
export default function RolesCard({ roles, members, canManage, onDelete }: RolesCardProps) {
  // Hooks
  const copy = useCopy(staffContent)

  // Render logic
  const r = copy.roles

  return (
    <SettingsTable
      actions={canManage}
      columns={[
        { label: r.columns.role },
        { label: r.columns.type, className: 'hidden sm:table-cell' },
        { label: r.columns.members, className: 'text-right' },
      ]}
    >
      {roles.length === 0 ? (
        <SettingsTableRow>
          <SettingsTableCell className="text-muted-foreground">{r.empty}</SettingsTableCell>
        </SettingsTableRow>
      ) : (
        roles.map((role) => {
          const href = routes.settings.role(role.id)
          const users = members.filter((m) => m.roleId === role.id).length
          return (
            <SettingsTableRow key={role.id} href={href}>
              <SettingsTableCell className="py-3">
                <Link
                  href={href}
                  prefetch={false}
                  className="block truncate font-medium text-ink-strong hover:underline focus-visible:underline focus-visible:outline-none"
                >
                  {role.name}
                </Link>
                {role.description ? (
                  <p className="truncate text-caption text-muted-foreground">{role.description}</p>
                ) : null}
              </SettingsTableCell>
              <SettingsTableCell className="hidden text-muted-foreground sm:table-cell">
                {role.isSystem ? r.builtIn : r.custom}
              </SettingsTableCell>
              <SettingsTableCell className="text-right tabular-nums">{users}</SettingsTableCell>
              {canManage ? (
                <SettingsTableCell className="w-px p-0 pr-2 whitespace-nowrap md:last:pr-4">
                  {role.isSystem ? null : (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={r.delete}
                      title={r.delete}
                      onClick={() => onDelete(role)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </SettingsTableCell>
              ) : null}
            </SettingsTableRow>
          )
        })
      )}
    </SettingsTable>
  )
}
