'use client'

import { Eye, History, type IconComponent, Pencil, Trash2 } from '@commerce/ui/icons'
import ActionMenu from '@/components/layout/action-menu'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'

export type ThemeAction = 'rename' | 'duplicate' | 'versions' | 'download' | 'delete'

/* Shopify draws an icon on Preview, Rename, the version line and Delete only. */
const ACTION_ICONS: Partial<Record<ThemeAction, IconComponent>> = {
  rename: Pencil,
  versions: History,
}

/* Shopify's groups: Preview, Rename | Duplicate, Edit code, Download | Version, Delete. */
const GROUP_START: Partial<Record<ThemeAction, true>> = { duplicate: true, versions: true }

type ThemeActionsMenuProps = {
  actions: readonly ThemeAction[]
  /** Edit code, after Duplicate (Shopify's place). */
  codeHref?: string
  /** An imported theme's import report, after Download (where Shopify has its theme tools). */
  reportHref?: string | undefined
  /** The ⋯ drawn by the caller (the live card's white one on the picture). */
  triggerClassName?: string
  /** The storefront showing this theme, opened in a new tab; first, as Shopify's Preview. */
  previewHref?: string
  /** The live theme's ⋯ sits on its card in a rim; rows keep the bare kebab. */
  variant?: 'default' | 'outline' | 'plain' | 'bare'
  /** The trigger's name for screen readers (the live card's "Live theme actions"). */
  label?: string
  disabled?: boolean
  onAction: (action: ThemeAction) => void
}

/**
 * The ⋯ on a theme, in Shopify's order: Preview, Rename, then Duplicate, Edit code, Download
 * (and an imported theme's report), then Version history, then Delete. Edit theme is its own
 * button beside it.
 */
export default function ThemeActionsMenu({
  actions,
  codeHref,
  reportHref,
  triggerClassName,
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
      triggerClassName={triggerClassName}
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
        { label: labels.editCode, href: codeHref, hidden: !codeHref },
        item('download'),
        { label: labels.importReport, href: reportHref, hidden: !reportHref },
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
