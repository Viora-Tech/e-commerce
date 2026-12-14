'use client'

import type { ColorScheme, Theme } from '@commerce/core/theme'
import { Moon, MoreHorizontal, Sun, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { LabelGroup } from '@/lib/label-group'
import SwatchRow from './swatch-row'

type SchemeEditorProps = {
  theme: Theme
  schemeId: string
  onChange: (next: Theme) => void
  onClose: () => void
}

type Role = Exclude<keyof ColorScheme, 'id' | 'name'>

/** The scheme's colours, in Figma's order. */
const ROLES: Role[] = [
  'background',
  'text',
  'textMuted',
  'line',
  'surface',
  'button',
  'buttonText',
  'accent',
]

/**
 * One colour scheme open in the right panel, Shopify's (Figma "Editor sidebars · Shopify copy",
 * frame 6): "Editing Charcoal" with ⋯ (use it on light or dark pages) and ×, a preview tile, one
 * line saying the change reaches every section using it, then its eight colours as name plus
 * swatch-and-code rows.
 */
export default function SchemeEditor({ theme, schemeId, onChange, onClose }: SchemeEditorProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)

  // Helpers
  const setRole = (role: Role, hex: string) =>
    onChange({
      ...theme,
      schemes: theme.schemes.map((s) => (s.id === schemeId ? { ...s, [role]: hex } : s)),
    })

  // Early returns
  const scheme = theme.schemes.find((s) => s.id === schemeId)
  if (!scheme) return null

  // Render logic
  const actions = [
    {
      label: copy.useOnLight,
      icon: Sun,
      off: theme.lightScheme === scheme.id,
      onSelect: () => onChange({ ...theme, lightScheme: scheme.id }),
    },
    ...(theme.darkMode.enabled
      ? [
          {
            label: copy.useOnDark,
            icon: Moon,
            off: theme.darkScheme === scheme.id,
            onSelect: () => onChange({ ...theme, darkScheme: scheme.id }),
          },
        ]
      : []),
  ].filter((a) => !a.off)

  return (
    <section aria-label={copy.editingScheme(scheme.name)} className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-4">
        <h2 className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold text-foreground">
          {copy.editingScheme(scheme.name)}
        </h2>
        {actions.length > 0 ? (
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
              {actions.map((a) => (
                <DropdownMenuItem key={a.label} onClick={a.onSelect}>
                  <a.icon aria-hidden />
                  {a.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground hover:text-foreground"
          onClick={onClose}
          aria-label={copy.closeScheme}
          title={copy.closeScheme}
        >
          <X aria-hidden className="size-4" />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4">
        <div
          aria-hidden
          className="flex h-[4.375rem] flex-col items-center justify-center gap-1.5 rounded-lg border border-border"
          style={{ backgroundColor: scheme.background, color: scheme.text }}
        >
          <span className="text-xl leading-6">Aa</span>
          <span className="flex items-center gap-0.5">
            <span className="h-1.5 w-4 rounded-full" style={{ backgroundColor: scheme.button }} />
            <span className="h-1.5 w-4 rounded-full border" style={{ borderColor: scheme.text }} />
          </span>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {copy.schemeEditHelp(scheme.name)}
        </p>
        {/* The scheme's colours share one placement: if one name goes above, all do. */}
        <LabelGroup value={ROLES.map((role) => copy.schemeRoles[role])}>
          {ROLES.map((role) => (
            <SwatchRow
              key={role}
              label={copy.schemeRoles[role]}
              value={scheme[role]}
              onChange={(hex) => setRole(role, hex)}
            />
          ))}
        </LabelGroup>
      </div>
    </section>
  )
}
