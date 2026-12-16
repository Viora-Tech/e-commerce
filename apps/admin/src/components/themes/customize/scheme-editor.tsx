'use client'

import type { ColorScheme, Theme } from '@commerce/core/theme'
import {
  ChevronLeftIcon,
  Copy,
  Moon,
  MoreHorizontal,
  Pencil,
  Sun,
  Trash2,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useState } from 'react'
import NameDialog from '@/components/fields/name-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { useCustomizePuck } from '@/lib/customize-puck'
import { LabelGroup } from '@/lib/label-group'
import SwatchRow from './swatch-row'

type SchemeEditorProps = {
  theme: Theme
  schemeId: string
  onChange: (next: Theme) => void
  onClose: () => void
}

type SolidRole = 'solidButton' | 'solidButtonText'
type Role = Exclude<keyof ColorScheme, 'id' | 'name' | SolidRole>

/** The scheme's colours, in frame 34's order: what a shopper sees first, then the finer ones. */
const ROLES: Role[] = [
  'background',
  'text',
  'button',
  'buttonText',
  'accent',
  'line',
  'textMuted',
  'surface',
]

/** Solid buttons in their own colours: listed only for a scheme that sets them. */
const SOLID_ROLES: SolidRole[] = ['solidButton', 'solidButtonText']

/** A free `scheme-N` id for a duplicate. */
function freeId(theme: Theme): string {
  const ids = new Set(theme.schemes.map((s) => s.id))
  let n = theme.schemes.length + 1
  while (ids.has(`scheme-${n}`)) n++
  return `scheme-${n}`
}

/**
 * One colour scheme open in the right panel (frame 34): ‹ back and its name, ⋯ (rename,
 * duplicate, use on light or dark pages, and delete, only when no page default and no section on
 * this page uses it), a preview tile ("Aa" and its two buttons) that follows every change, then
 * one row per colour.
 */
export default function SchemeEditor({ theme, schemeId, onChange, onClose }: SchemeEditorProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const [renaming, setRenaming] = useState(false)
  // Sections keep their scheme as `style.colorScheme`; the open page's tree says which are used.
  const pageUses = useCustomizePuck((s) =>
    JSON.stringify(s.appState.data).includes(`"colorScheme":"${schemeId}"`),
  )

  // Helpers
  const setScheme = (patch: Partial<ColorScheme>) =>
    onChange({
      ...theme,
      schemes: theme.schemes.map((s) => (s.id === schemeId ? { ...s, ...patch } : s)),
    })

  // Event handlers
  const handleDuplicate = (scheme: ColorScheme) => {
    const copied = { ...scheme, id: freeId(theme), name: copy.schemeCopyName(scheme.name) }
    onChange({ ...theme, schemes: [...theme.schemes, copied] })
  }
  const handleDelete = () => {
    onChange({ ...theme, schemes: theme.schemes.filter((s) => s.id !== schemeId) })
    onClose()
  }

  // Early returns
  const scheme = theme.schemes.find((s) => s.id === schemeId)
  if (!scheme) return null

  // Render logic
  const rows = [
    ...ROLES.map((role) => ({ role, label: copy.schemeRoles[role], value: scheme[role] })),
    ...SOLID_ROLES.map((role) => ({ role, label: copy.solidRoles[role], value: scheme[role] })),
  ].flatMap(({ value, ...row }) => (value ? [{ ...row, value }] : []))
  const usedByPages =
    theme.lightScheme === scheme.id || (theme.darkMode.enabled && theme.darkScheme === scheme.id)
  const canDelete = theme.schemes.length > 1 && !usedByPages && !pageUses
  const modes = [
    { label: copy.useOnLight, icon: Sun, off: theme.lightScheme === scheme.id, key: 'lightScheme' },
    ...(theme.darkMode.enabled
      ? [
          {
            label: copy.useOnDark,
            icon: Moon,
            off: theme.darkScheme === scheme.id,
            key: 'darkScheme',
          },
        ]
      : []),
  ].filter((a) => !a.off)

  return (
    <section aria-label={copy.editingScheme(scheme.name)} className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground hover:text-foreground"
          onClick={onClose}
          aria-label={copy.closeScheme}
          title={copy.closeScheme}
        >
          <ChevronLeftIcon aria-hidden className="size-4" />
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold text-foreground">
          {scheme.name}
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                className="text-muted-foreground hover:text-foreground"
                aria-label={copy.schemeMore(scheme.name)}
                title={copy.schemeMore(scheme.name)}
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <Pencil aria-hidden />
              {copy.renameScheme}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleDuplicate(scheme)}>
              <Copy aria-hidden />
              {copy.duplicateScheme}
            </DropdownMenuItem>
            {modes.map((a) => (
              <DropdownMenuItem
                key={a.key}
                onClick={() => onChange({ ...theme, [a.key]: scheme.id })}
              >
                <a.icon aria-hidden />
                {a.label}
              </DropdownMenuItem>
            ))}
            {canDelete ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={handleDelete}>
                  <Trash2 aria-hidden />
                  {copy.deleteScheme}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4">
        <div
          aria-hidden
          className="flex h-[6.25rem] flex-col items-center justify-center gap-2 rounded-lg border border-border"
          style={{ backgroundColor: scheme.background, color: scheme.text }}
        >
          <span className="text-2xl leading-7 font-semibold">Aa</span>
          <span className="flex items-center gap-1.5">
            <span
              className="rounded-full px-3 py-0.5 text-xs leading-4"
              style={{ backgroundColor: scheme.button, color: scheme.buttonText }}
            >
              {copy.schemeSample}
            </span>
            <span
              className="rounded-full border px-3 py-0.5 text-xs leading-4"
              style={{ borderColor: scheme.text, color: scheme.text }}
            >
              {copy.schemeSample}
            </span>
          </span>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {copy.schemeEditHelp(scheme.name)}
        </p>
        {/* The scheme's colours share one placement: if one name goes above, all do. */}
        <LabelGroup value={rows.map((row) => row.label)}>
          {rows.map(({ role, label, value }) => (
            <SwatchRow
              key={role}
              label={label}
              value={value}
              onChange={(hex) => setScheme({ [role]: hex })}
            />
          ))}
        </LabelGroup>
      </div>
      <NameDialog
        open={renaming}
        title={copy.renameSchemeTitle}
        label={copy.schemeName}
        initialName={scheme.name}
        submitLabel={copy.save}
        cancelLabel={copy.cancel}
        maxLength={40}
        onCancel={() => setRenaming(false)}
        onSubmit={(name) => {
          setScheme({ name })
          setRenaming(false)
        }}
      />
    </section>
  )
}
