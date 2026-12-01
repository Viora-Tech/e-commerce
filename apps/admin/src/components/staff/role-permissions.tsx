'use client'

import {
  ALL_PERMISSIONS,
  type Permission,
  RESOURCE_METADATA,
  type Resource,
  statement,
} from '@commerce/core/permissions'
import { Search } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@commerce/ui/shadcn/input-group'
import { useState } from 'react'
import { staffContent } from '@/data/staff'
import { useCopy } from '@/hooks/use-copy'
import { type EditRules, type RoleAccess, resourcePermissions, setGranted } from './role-access'
import RolePermissionGroup from './role-permission-group'

type RolePermissionsProps = {
  value: RoleAccess
  onChange: (next: RoleAccess) => void
  rules: EditRules
}

const RESOURCES = Object.keys(statement) as Resource[]

type ActionNames = (typeof staffContent)['roleForm']['actions']

/** The rows of `resource` a search keeps: all of them when the area's name matches. */
function matchRows(resource: Resource, needle: string, actions: ActionNames): Permission[] {
  const rows = resourcePermissions(resource)
  if (!needle) return rows
  if (RESOURCE_METADATA[resource].label.toLowerCase().includes(needle)) return rows
  return rows.filter((p) => {
    const action = p.slice(resource.length + 1) as keyof ActionNames
    return actions[action].toLowerCase().includes(needle)
  })
}

/**
 * The role page's permissions, laid out as Shopify's Add role (owner, 1 Dec 2026): one card with a
 * search, "Select all permissions" and "Expand all", then each area as a row with its own
 * checkbox and count that opens to a checkbox per permission. Ask first (our approvals) rides on
 * the same rows (`role-permission-group.tsx`); the rules live in `role-access.ts`.
 */
export default function RolePermissions({ value, onChange, rules }: RolePermissionsProps) {
  // Hooks
  const copy = useCopy(staffContent)
  const [query, setQuery] = useState('')
  const [openAreas, setOpenAreas] = useState<Resource[]>([])

  // Event handlers
  const handleToggleArea = (resource: Resource) =>
    setOpenAreas((open) =>
      open.includes(resource) ? open.filter((r) => r !== resource) : [...open, resource],
    )

  const handleExpandAll = () =>
    setOpenAreas((open) => (open.length === RESOURCES.length ? [] : RESOURCES))

  // Render logic
  const f = copy.roleForm
  const allOpen = openAreas.length === RESOURCES.length
  const needle = query.trim().toLowerCase()
  const groups = RESOURCES.map((resource) => ({
    resource,
    shown: matchRows(resource, needle, f.actions),
  })).filter((g) => g.shown.length > 0)
  const granted = value.granted.length

  return (
    <div className="flex flex-col overflow-hidden rounded-lg surface-card">
      <div className="border-b border-line p-3">
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={query}
            aria-label={f.searchPlaceholder}
            placeholder={f.searchPlaceholder}
            onChange={(e) => setQuery(e.target.value)}
          />
        </InputGroup>
      </div>
      <div className="flex min-h-11 items-center gap-3 border-b border-line bg-muted/50 px-3">
        <label
          htmlFor="perm-select-all"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-body font-medium text-ink-strong has-disabled:cursor-not-allowed"
        >
          <Checkbox
            id="perm-select-all"
            checked={granted === ALL_PERMISSIONS.length}
            indeterminate={granted > 0 && granted < ALL_PERMISSIONS.length}
            disabled={rules.grantsLocked}
            onCheckedChange={(on) =>
              onChange(setGranted(value, ALL_PERMISSIONS, on === true, rules))
            }
          />
          {f.selectAll}
        </label>
        <Button type="button" variant="link" size="sm" onClick={handleExpandAll}>
          {allOpen ? f.collapseAll : f.expandAll}
        </Button>
      </div>
      {groups.length === 0 ? (
        <p className="px-4 py-6 text-center text-body text-muted-foreground">{f.noMatch}</p>
      ) : (
        <ul className="flex flex-col">
          {groups.map(({ resource, shown }) => (
            <RolePermissionGroup
              key={resource}
              resource={resource}
              shown={shown}
              value={value}
              onChange={onChange}
              rules={rules}
              // A search opens every area it matched, so the hits show.
              open={needle !== '' || openAreas.includes(resource)}
              onToggleOpen={() => handleToggleArea(resource)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
