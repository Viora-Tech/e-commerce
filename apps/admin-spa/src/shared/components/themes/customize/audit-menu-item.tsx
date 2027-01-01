'use client'

import { ShieldCheck } from '@commerce/ui/icons'
import { DropdownMenuItem } from '@commerce/ui/shadcn/dropdown-menu'
import { useDeferredValue } from 'react'
import CountBadge from '@/components/layout/count-badge'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { auditTemplate } from '@/lib/customize-audit'
import type { CustomizeDoc } from '@/lib/customize-doc'
import { useCustomizePuck } from '@/lib/customize-puck'
import { useThemePreview } from '@/lib/customize-theme-context'

type AuditMenuItemProps = {
  onSelect: () => void
}

/**
 * The ⋯ menu's "Audit this page" (it was a tab beside Layers; owner, 5 Dec), with the number of
 * issues beside it so they are noticed before opening it. Drawn only while the menu is open.
 */
export default function AuditMenuItem({ onSelect }: AuditMenuItemProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)
  // The count reads the whole page: worked out after the menu has painted.
  const data = useDeferredValue(useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc))
  const components = useCustomizePuck((s) => s.config.components)
  const theme = useThemePreview()

  // Render logic
  const count = auditTemplate(
    data,
    (type) => components[type]?.defaultProps as Record<string, unknown> | undefined,
    theme,
  ).length

  return (
    <DropdownMenuItem onClick={onSelect}>
      <ShieldCheck aria-hidden className="size-4 text-muted-foreground" />
      {copy.audit}
      {count > 0 ? <CountBadge n={count} className="ml-auto" /> : null}
    </DropdownMenuItem>
  )
}
