'use client'

import {
  Braces,
  Copy,
  Download,
  Eye,
  History,
  type IconComponent,
  Pencil,
  Trash2,
} from '@commerce/ui/icons'
import ActionMenu from '@/components/layout/action-menu'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'

export type ThemeAction = 'rename' | 'duplicate' | 'versions' | 'download' | 'delete'

const ACTION_ICONS: Record<Exclude<ThemeAction, 'delete'>, IconComponent> = {
  rename: Pencil,
  duplicate: Copy,
  versions: History,
  download: Download,
}

/* Shopify's groups: Preview, Rename | Duplicate, Edit code, Download | Version, Delete. */
const GROUP_START: Partial<Record<ThemeAction, true>> = { duplicate: true, versions: true }

type ThemeActionsMenuProps = {
  actions: readonly ThemeAction[]
  /** Edit code, after Duplicate (Shopify's place). */
  codeHref?: string
  /** The storefront showing this theme, opened in a new tab; first, as Shopify's Preview. */
  previewHref?: string
  /** The live theme's ⋯ sits on its card in a rim; rows keep the bare kebab. */
  variant?: 'default' | 'outline' | 'plain'
  /** The trigger's name for screen readers (the live card's "Live theme actions"). */
  label?: string
  disabled?: boolean
  onAction: (action: ThemeAction) => void
}

/**
 * The ⋯ on a theme, in Shopify's order: Preview, Rename, then Duplicate, Edit code and
 * Download, then Version history and Delete. Edit theme is its own button beside it.
 */
export default function ThemeActionsMenu({
  actions,
  codeHref,
  previewHref,
  variant = 'outline',
  label,
  disabled,
  onAction,
}: ThemeActionsMenuProps) {
  // Hooks
  const labels = useCopy(themesContent.library)

  // Render logic
  const has = (a: ThemeAction) => actions.includes(a)
  const item = (a: Exclude<ThemeAction, 'delete'>) => ({
    label: labels[a],
    icon: ACTION_ICONS[a],
    hidden: !has(a),
    separatorBefore: GROUP_START[a] === true,
    onSelect: () => onAction(a),
  })

  return (
    <ActionMenu
      label={label ?? labels.actions}
      variant={variant}
      size="md"
      align="end"
      disabled={disabled}
      items={[
        {
          label: labels.preview,
          icon: Eye,
          href: previewHref,
          newTab: true,
          hidden: !previewHref,
        },
        item('rename'),
        item('duplicate'),
        { label: labels.editCode, icon: Braces, href: codeHref, hidden: !codeHref },
        item('download'),
        item('versions'),
        {
          label: labels.delete,
          icon: Trash2,
          destructive: true,
          hidden: !has('delete'),
          onSelect: () => onAction('delete'),
        },
      ]}
    />
  )
}
