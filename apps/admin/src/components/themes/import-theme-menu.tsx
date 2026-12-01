'use client'

import { Upload } from '@commerce/ui/icons'
import ActionMenu from '@/components/layout/action-menu'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type ImportThemeMenuProps = { disabled?: boolean }

/**
 * Shopify's "Import ▾" beside New on Draft themes: Upload zip file opens our Shopify theme import
 * (Shopify's second item, Connect from GitHub, has no counterpart here).
 */
export default function ImportThemeMenu({ disabled }: ImportThemeMenuProps) {
  // Hooks
  const copy = useCopy(themesContent.library)

  // Render logic
  return (
    <ActionMenu
      label={copy.importMenu}
      trigger="button"
      buttonSize="sm"
      align="end"
      disabled={disabled}
      items={[{ label: copy.importZip, icon: Upload, href: routes.onlineStore.themeImportNew() }]}
    />
  )
}
