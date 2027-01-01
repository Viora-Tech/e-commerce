'use client'

import {
  CircleCheck,
  Copy,
  Download,
  Eye,
  FieldText,
  FileText,
  History,
  Pencil,
  Trash2,
} from '@commerce/ui/icons'
import ActionMenu from '@/components/layout/action-menu'
import { themesContent } from '@/data/themes'
import { themesPageContent } from '@/data/themes-page'
import { useCopy } from '@/hooks/use-copy'

export type ThemeAction =
  | 'preview'
  | 'publish'
  | 'rename'
  | 'duplicate'
  | 'versions'
  | 'download'
  | 'delete'

type ThemeActionsMenuProps = {
  /** What this theme can do now: the live theme has no Publish or Remove. */
  actions: readonly ThemeAction[]
  codeHref: string
  /** An imported theme's import report. */
  reportHref?: string | undefined
  /**
   * The live theme's Preview: the store itself, in a new tab. A draft's Preview is the `preview`
   * action, which opens Share a preview.
   */
  previewHref?: string | undefined
  /** The trigger's name for screen readers (the live card's "Live theme actions"). */
  label?: string
  disabled?: boolean
  onAction: (action: ThemeAction) => void
}

/**
 * The ⋯ on a theme (Figma "Editor sidebars · Shopify copy", frame 73): Preview, Publish, then
 * Rename, Duplicate, Download, Edit code (and, not in the frame, an imported theme's report and
 * Version history), then Remove in red. Customize is its own button beside it.
 */
export default function ThemeActionsMenu({
  actions,
  codeHref,
  reportHref,
  previewHref,
  label,
  disabled,
  onAction,
}: ThemeActionsMenuProps) {
  // Hooks
  const labels = useCopy(themesContent.library)
  const page = useCopy(themesPageContent)

  // Helpers
  const act = (a: ThemeAction) => ({ hidden: !actions.includes(a), onSelect: () => onAction(a) })

  // Render logic
  return (
    <ActionMenu
      label={label ?? labels.actions}
      variant="outline"
      size="sm"
      align="end"
      disabled={disabled}
      contentClassName="min-w-60"
      items={[
        previewHref
          ? { label: labels.preview, icon: Eye, href: previewHref, newTab: true }
          : { label: labels.preview, icon: Eye, ...act('preview') },
        { label: labels.publish, icon: CircleCheck, ...act('publish') },
        { label: labels.rename, icon: FieldText, separatorBefore: true, ...act('rename') },
        { label: labels.duplicate, icon: Copy, ...act('duplicate') },
        { label: labels.download, icon: Download, ...act('download') },
        { label: labels.editCode, icon: Pencil, href: codeHref },
        { label: labels.importReport, icon: FileText, href: reportHref, hidden: !reportHref },
        { label: labels.versions, icon: History, ...act('versions') },
        { label: page.remove, icon: Trash2, destructive: true, ...act('delete') },
      ]}
    />
  )
}
