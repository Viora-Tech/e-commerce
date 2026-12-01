'use client'

import { type Permission, RESOURCE_METADATA, type Resource } from '@commerce/core/permissions'
import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { staffContent } from '@/data/staff'
import { useCopy } from '@/hooks/use-copy'
import {
  askable,
  canPick,
  type EditRules,
  levelOf,
  pickLevel,
  type RoleAccess,
  resourcePermissions,
  setGranted,
} from './role-access'

type RolePermissionGroupProps = {
  resource: Resource
  /** The rows the search leaves; every row of the area without a search. */
  shown: Permission[]
  value: RoleAccess
  onChange: (next: RoleAccess) => void
  rules: EditRules
  open: boolean
  onToggleOpen: () => void
}

type ActionName = keyof (typeof staffContent)['roleForm']['actions']

/** `orders.refund` → `refund`, the key of its Shopify-style name. */
const actionOf = (permission: Permission, resource: Resource) =>
  permission.slice(resource.length + 1) as ActionName

/**
 * One area of Shopify's role permissions (Orders, Products, …): a checkbox for the whole area, its
 * name, "3/5" granted and a chevron; open, a checkbox per permission. On a role that can ask
 * first, a permission that can wait for approval has an "Ask first" box at the end of its row.
 * Every change goes through `role-access.ts`, so the server's rules hold here too.
 */
export default function RolePermissionGroup({
  resource,
  shown,
  value,
  onChange,
  rules,
  open,
  onToggleOpen,
}: RolePermissionGroupProps) {
  // Hooks
  const copy = useCopy(staffContent)

  // Event handlers
  const handleGrant = (permission: Permission, on: boolean) =>
    onChange(pickLevel(value, permission, on ? 'allowed' : 'off', rules))

  const handleAsk = (permission: Permission, on: boolean) =>
    onChange(pickLevel(value, permission, on ? 'ask' : 'allowed', rules))

  const handleGroup = (on: boolean) =>
    onChange(setGranted(value, resourcePermissions(resource), on, rules))

  // Render logic
  const f = copy.roleForm
  const all = resourcePermissions(resource)
  const granted = all.filter((p) => value.granted.includes(p)).length
  const label = RESOURCE_METADATA[resource].label
  const panelId = `perm-group-${resource}`

  return (
    <li className="flex flex-col border-b border-line last:border-b-0">
      <div className="flex min-h-11 items-center gap-3 px-3">
        <Checkbox
          aria-label={label}
          checked={granted === all.length}
          indeterminate={granted > 0 && granted < all.length}
          disabled={rules.grantsLocked}
          onCheckedChange={(on) => handleGroup(on === true)}
        />
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggleOpen}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-sm text-left text-body text-ink-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
          <span className="text-caption text-muted-foreground tabular-nums">
            {f.count(granted, all.length)}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180',
            )}
          />
        </button>
      </div>
      {open ? (
        <ul id={panelId} className="flex flex-col pb-2">
          {shown.map((permission) => {
            const name = f.actions[actionOf(permission, resource)]
            const level = levelOf(value, permission, rules.showAsk)
            const on = level !== 'off'
            const canAsk = askable(permission, rules.showAsk)
            return (
              <li key={permission} className="flex min-h-9 items-center gap-3 pr-3 pl-10">
                <label
                  htmlFor={`perm-${permission}`}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-body text-foreground has-disabled:cursor-not-allowed"
                >
                  <Checkbox
                    id={`perm-${permission}`}
                    checked={on}
                    disabled={!canPick(value, permission, on ? 'off' : 'allowed', rules)}
                    onCheckedChange={(next) => handleGrant(permission, next === true)}
                  />
                  <span className="min-w-0 truncate">{name}</span>
                </label>
                {canAsk ? (
                  <label
                    htmlFor={`ask-${permission}`}
                    className="flex shrink-0 cursor-pointer items-center gap-2 text-caption text-muted-foreground has-disabled:cursor-not-allowed"
                  >
                    <Checkbox
                      id={`ask-${permission}`}
                      aria-label={f.askFirstFor(`${label} · ${name}`)}
                      checked={level === 'ask'}
                      disabled={
                        !canPick(value, permission, level === 'ask' ? 'allowed' : 'ask', rules)
                      }
                      onCheckedChange={(next) => handleAsk(permission, next === true)}
                    />
                    <span aria-hidden="true">{f.askFirst}</span>
                  </label>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}
