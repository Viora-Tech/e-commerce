'use client'

import { resolveAppEmbeds, type Theme } from '@commerce/core/theme'
import type { NodeId } from '@commerce/editor-core'
import {
  AiIcon,
  ExternalLink,
  FileText,
  Globe,
  HelpCircle,
  History,
  Keyboard,
  Layers,
  LinkIcon,
  Megaphone,
  Monitor,
  Palette,
  Plus,
  Puzzle,
  Redo,
  Save,
  Settings,
  ShieldCheck,
  Trash2,
  Undo,
} from '@commerce/ui/icons'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@commerce/ui/shadcn/command'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { customizeToolsContent } from '@/data/customize-tools'
import { useCopy } from '@/hooks/use-copy'
import { modKey } from '@/lib/assistant-events'
import { editorAppEmbedSources } from '@/lib/customize-app-embeds'
import { type CommandIcon, editorCommands, filterCommands } from '@/lib/customize-commands'
import { rowName } from '@/lib/own-editor/layers'
import { useEditor, useEditorValue, useOwnConfig } from '@/lib/own-editor/use-editor'
import AppEmbedIcon from '../customize/app-embed-icon'
import { EDITOR_HELP_URL, editorSupportUrl } from '../customize/customize-rail'
import { editorPages, type TemplateRef, templateLabel } from '../customize/template-picker'

type OwnCommandBarProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  alternates: { template: string; suffix: string }[]
  onPage: (ref: TemplateRef) => void
  settings: Theme
  onSettings: (next: Theme) => void
  installedApps: string[]
  onTab: (tab: 'sections' | 'theme' | 'apps') => void
  onAi: () => void
  onHistory: () => void
  /** Add a page section after the selected one (or at the end). */
  onAdd: () => void
  onDevice: (device: 'desktop' | 'mobile') => void
  onSave: () => void
  onPublish?: (() => void) | undefined
  previewHref: string
  dirty: boolean
  live: boolean
}

const ICONS: Record<CommandIcon, typeof Plus> = {
  add: Plus,
  section: Layers,
  page: FileText,
  theme: Palette,
  apps: Puzzle,
  undo: Undo,
  redo: Redo,
  save: Save,
  publish: Globe,
  preview: ExternalLink,
  device: Monitor,
  versions: History,
  shortcuts: Keyboard,
  settings: Settings,
  ai: AiIcon,
  audit: ShieldCheck,
  news: Megaphone,
  help: HelpCircle,
  support: LinkIcon,
  remove: Trash2,
}

/** Entries the Puck editor's bar has that the own editor has no place for yet. */
const NOT_HERE = new Set(['page-settings', 'audit', 'shortcuts', 'whats-new', 'device:tablet'])

/**
 * Ctrl/⌘+K in the own editor: the Puck editor's command bar entries (`editorCommands`, searched
 * by `filterCommands`) run against the `@commerce/editor-core` editor: go to a section or page,
 * open a panel, switch an app embed, undo, redo, save, publish, preview, device, Version history,
 * remove the selected section.
 */
export default function OwnCommandBar({
  open,
  onOpenChange,
  alternates,
  onPage,
  settings,
  onSettings,
  installedApps,
  onTab,
  onAi,
  onHistory,
  onAdd,
  onDevice,
  onSave,
  onPublish,
  previewHref,
  dirty,
  live,
}: OwnCommandBarProps) {
  // Hooks
  const copy = useCopy(customizeToolsContent.command)
  const templates = useCopy(customizeContent.templates)
  const help = useCopy(customizeContent.help)
  const editor = useEditor()
  const config = useOwnConfig()
  const [search, setSearch] = useState('')
  const canUndo = useEditorValue((s) => s.canUndo)
  const canRedo = useEditorValue((s) => s.canRedo)
  const selectedId = useEditorValue((s) => s.selected)

  // Helpers
  const sectionsOf = (): { key: NodeId; name: string; select: () => void }[] =>
    (['header', 'main', 'footer'] as const).flatMap((part) => {
      const root = editor.doc.parts[part]
      const ids = root ? (editor.node(root)?.slots.content ?? []) : []
      return ids.map((id) => ({
        key: id,
        name: rowName(editor.node(id), config.labelOf),
        select: () => {
          onTab('sections')
          editor.select(id)
        },
      }))
    })

  // Event handlers
  const close = () => {
    setSearch('')
    onOpenChange(false)
  }

  // Early returns
  if (!open) return null

  // Render logic
  const selected = selectedId ? editor.node(selectedId) : undefined
  const embeds = resolveAppEmbeds(editorAppEmbedSources(new Set(installedApps)), settings.appEmbeds)
  const commands = editorCommands(
    {
      sections: sectionsOf(),
      selected: selected ? rowName(selected, config.labelOf) : null,
      pages: editorPages(alternates).map((ref) => ({
        key: `${ref.key}.${ref.suffix}`,
        label: templateLabel(ref, templates),
        open: () => onPage(ref),
      })),
      themeGroups: [],
      embeds: embeds.map((e) => ({
        type: e.embed.type,
        label: e.embed.label,
        enabled: e.enabled,
        appId: e.appId,
      })),
      canUndo,
      canRedo,
      dirty,
      canPublish: Boolean(onPublish),
      live,
    },
    {
      addSection: onAdd,
      openTheme: () => onTab('theme'),
      openApps: () => onTab('apps'),
      openPageSettings: () => undefined,
      openAi: onAi,
      openAudit: () => undefined,
      toggleEmbed: (type, on) => {
        const embed = embeds.find((e) => e.embed.type === type)
        if (embed)
          onSettings({
            ...settings,
            appEmbeds: { ...settings.appEmbeds, [type]: { enabled: on, settings: embed.props } },
          })
      },
      undo: () => editor.undo(),
      redo: () => editor.redo(),
      save: onSave,
      publish: () => onPublish?.(),
      preview: () => window.open(previewHref, '_blank', 'noreferrer'),
      device: (d) => onDevice(d === 'mobile' ? 'mobile' : 'desktop'),
      versions: onHistory,
      shortcuts: () => undefined,
      whatsNew: () => undefined,
      help: () => window.open(EDITOR_HELP_URL, '_blank', 'noreferrer'),
      support: () => window.open(editorSupportUrl(help.supportGreeting), '_blank', 'noreferrer'),
      removeSelected: () => {
        if (selectedId) editor.remove(selectedId)
      },
    },
    copy,
    modKey(),
  ).filter((c) => !NOT_HERE.has(c.id))
  const shown = filterCommands(commands, search)
  const groups = (['add', 'goTo', 'do'] as const).map((group) => ({
    group,
    items: shown.filter((c) => c.group === group),
  }))
  return (
    <CommandDialog
      open
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      title={copy.label}
      description={copy.placeholder}
      className="sm:max-w-[36rem]"
    >
      <Command loop shouldFilter={false}>
        <CommandInput placeholder={copy.placeholder} value={search} onValueChange={setSearch} />
        <CommandList className="max-h-[min(26rem,60dvh)]">
          <CommandEmpty>{copy.empty}</CommandEmpty>
          {groups.map(({ group, items }) =>
            items.length === 0 ? null : (
              <CommandGroup key={group} heading={copy.groups[group]}>
                {items.map((c) => {
                  const Icon = ICONS[c.icon]
                  return (
                    <CommandItem
                      key={c.id}
                      value={c.id}
                      onSelect={() => {
                        close()
                        c.run()
                      }}
                    >
                      {c.appId ? (
                        <AppEmbedIcon appId={c.appId} size={20} />
                      ) : (
                        <Icon aria-hidden className="size-4 text-muted-foreground" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{c.label}</span>
                      {c.hint ? (
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                          {c.hint}
                        </span>
                      ) : null}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ),
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
