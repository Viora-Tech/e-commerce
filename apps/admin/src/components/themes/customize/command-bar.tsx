'use client'

import { resolveAppEmbeds, type Theme } from '@commerce/core/theme'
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
import { Kbd } from '@commerce/ui/shadcn/kbd'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { customizeToolsContent } from '@/data/customize-tools'
import { useCopy } from '@/hooks/use-copy'
import { modKey } from '@/lib/assistant-events'
import { editorAppEmbedSources } from '@/lib/customize-app-embeds'
import { type CommandIcon, editorCommands, filterCommands } from '@/lib/customize-commands'
import { type CustomizeDoc, FOOTER_ZONE, HEADER_ZONE, MAIN_ZONE } from '@/lib/customize-doc'
import { sectionName } from '@/lib/customize-insert'
import { anchorOf, useRequestInsert } from '@/lib/customize-insert-context'
import { usePanelOpener } from '@/lib/customize-panel'
import { useCustomizePuck } from '@/lib/customize-puck'
import { zoneItems } from '@/lib/customize-slots'
import { useInstalledApps, useLiquidHead, useThemePreview } from '@/lib/customize-theme-context'
import { useEditorTools } from '@/lib/customize-tools'
import type { PreviewDevice } from '../theme-preview'
import AppEmbedIcon from './app-embed-icon'
import { EDITOR_HELP_URL, editorSupportUrl } from './customize-rail'
import { type TemplateRef, templateLabel } from './template-picker'

type CommandBarProps = {
  /** Every page and template this theme has, to open from the bar. */
  pages: TemplateRef[]
  onTemplate: (ref: TemplateRef) => void
  onSettings: (next: Theme) => void
  onDevice: (device: PreviewDevice) => void
  onSave: () => void
  onPublish: () => void
  previewHref: string
  dirty: boolean
  live: boolean
  canPublish: boolean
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

/** Our own Theme settings groups, as the panel names them (`theme-panel.tsx`). */
const THEME_GROUPS = [
  'typography',
  'buttons',
  'layout',
  'cards',
  'cart',
  'social',
  'brand',
  'css',
] as const

/**
 * The Ctrl/⌘+K command bar (Figma 1235:163): one search over adding a section, going to a section,
 * page, Theme settings group or App embeds, and doing things (switch an app embed, undo, redo,
 * save, publish, preview, device, Version history, shortcuts, remove the selected section).
 * Arrow keys move, Enter runs, Esc closes; the entries come from `editorCommands`, searched by
 * `filterCommands` (titles first, no fuzzy letter matching).
 */
export default function CommandBar({
  pages,
  onTemplate,
  onSettings,
  onDevice,
  onSave,
  onPublish,
  previewHref,
  dirty,
  live,
  canPublish,
}: CommandBarProps) {
  // Hooks
  const copy = useCopy(customizeToolsContent.command)
  const templatesCopy = useCopy(customizeContent.templates)
  const themeCopy = useCopy(customizeContent.themePanel)
  const tools = useEditorTools()
  const [search, setSearch] = useState('')
  const openPanel = usePanelOpener()
  const requestInsert = useRequestInsert()
  const help = useCopy(customizeContent.help)
  const theme = useThemePreview()
  const installed = useInstalledApps()
  const liquidHead = useLiquidHead()
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const history = useCustomizePuck((s) => s.history)
  const components = useCustomizePuck((s) => s.config.components)
  const selector = useCustomizePuck((s) => s.appState.ui.itemSelector)
  // Read only while the bar is open: the whole page changes on every keystroke.
  const data = useCustomizePuck((s) =>
    tools.commandOpen ? (s.appState.data as unknown as CustomizeDoc) : null,
  )

  // Helpers
  const close = () => {
    tools.setCommandOpen(false)
    setSearch('')
  }
  const labelOf = (type: string) => components[type]?.label ?? type

  // Event handlers
  const openTheme = (group: string | null) => {
    openPanel('theme')
    if (!group) return
    // The panel draws on the next frame; open the group's folded row if it is closed.
    window.setTimeout(() => {
      const row = document.querySelector(`[data-folded-group="${CSS.escape(group)}"]`)
      const trigger = row?.querySelector<HTMLButtonElement>('button[aria-expanded]')
      if (trigger?.getAttribute('aria-expanded') === 'false') trigger.click()
      row?.scrollIntoView({ block: 'nearest' })
    }, 200)
  }

  // Render logic
  const sections = data
    ? [HEADER_ZONE, MAIN_ZONE, FOOTER_ZONE].flatMap((zone) =>
        zoneItems(data, zone).map((s, index) => ({
          key: s.props.id,
          name: sectionName(s, labelOf(s.type)),
          select: () => {
            openPanel('sections')
            dispatch({ type: 'setUi', ui: { itemSelector: { index, zone } } })
          },
        })),
      )
    : []
  const selectedSection =
    data && selector ? zoneItems(data, selector.zone ?? MAIN_ZONE)[selector.index] : undefined
  const embeds = theme
    ? resolveAppEmbeds(editorAppEmbedSources(new Set(installed)), theme.appEmbeds)
    : []

  const commands = editorCommands(
    {
      sections,
      selected: selectedSection
        ? sectionName(selectedSection, labelOf(selectedSection.type))
        : null,
      pages: pages.map((ref) => ({
        key: `${ref.key}.${ref.suffix}`,
        label: templateLabel(ref, templatesCopy),
        open: () => onTemplate(ref),
      })),
      themeGroups: liquidHead
        ? []
        : THEME_GROUPS.map((g) => ({
            key: g,
            label: g === 'typography' || g === 'buttons' ? themeCopy[g] : themeCopy.rows[g],
          })),
      embeds: embeds.map((e) => ({
        type: e.embed.type,
        label: e.embed.label,
        enabled: e.enabled,
        appId: e.appId,
      })),
      canUndo: history.hasPast,
      canRedo: history.hasFuture,
      dirty,
      canPublish,
      live,
    },
    {
      addSection: () => {
        // The Add popover opens under the panel switcher, after the selected section (in the
        // page body) or at the end of the page.
        const rail = document.querySelector('[data-rail]')
        if (!rail || !data) return
        const inBody = selector && (selector.zone ?? MAIN_ZONE) === MAIN_ZONE
        openPanel('sections')
        requestInsert({
          zone: MAIN_ZONE,
          index: inBody ? selector.index + 1 : zoneItems(data, MAIN_ZONE).length,
          anchor: anchorOf(rail),
          side: 'bottom',
        })
      },
      openTheme,
      openApps: () => openPanel('apps'),
      openPageSettings: () => openPanel('settings'),
      openAi: () => openPanel('ai'),
      openAudit: () => openPanel('audit'),
      toggleEmbed: (type, on) => {
        const embed = embeds.find((e) => e.embed.type === type)
        if (theme && embed)
          onSettings({
            ...theme,
            appEmbeds: { ...theme.appEmbeds, [type]: { enabled: on, settings: embed.props } },
          })
      },
      undo: history.back,
      redo: history.forward,
      save: onSave,
      publish: onPublish,
      preview: () => window.open(previewHref, '_blank', 'noreferrer'),
      device: onDevice,
      versions: () => tools.setVersionsOpen(true),
      shortcuts: tools.openShortcuts,
      whatsNew: tools.openWhatsNew,
      help: () => window.open(EDITOR_HELP_URL, '_blank', 'noreferrer'),
      support: () => window.open(editorSupportUrl(help.supportGreeting), '_blank', 'noreferrer'),
      removeSelected: () => {
        if (selector)
          dispatch({ type: 'remove', index: selector.index, zone: selector.zone ?? MAIN_ZONE })
      },
    },
    copy,
    modKey(),
  )
  const shown = filterCommands(commands, search)
  const groups = (['add', 'goTo', 'do'] as const).map((group) => ({
    group,
    items: shown.filter((c) => c.group === group),
  }))

  return (
    <CommandDialog
      open={tools.commandOpen}
      onOpenChange={(open) => (open ? tools.setCommandOpen(true) : close())}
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
        {/* Frame 28: each key as a chip, on a grey foot. */}
        <div className="flex items-center gap-4 border-t border-border bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Kbd>↑↓</Kbd>
            {copy.keys.move}
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>Enter</Kbd>
            {copy.keys.run}
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>Esc</Kbd>
            {copy.keys.close}
          </span>
        </div>
      </Command>
    </CommandDialog>
  )
}
