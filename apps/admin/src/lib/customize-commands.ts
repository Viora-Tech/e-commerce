/**
 * SOURCE OF TRUTH KEYWORDS: command bar, Ctrl+K, editor commands
 * WHAT:  The theme editor's command bar entries (Figma 1235:163), grouped Add / Go to / Do: add a
 *        section, jump to a section in Layers, open a page or template, open a Theme settings
 *        group or App embeds, switch an app embed, undo and redo, preview, save, publish, the
 *        device, Version history, keyboard shortcuts, and remove the selected section; Page
 *        settings, Build with AI and Audit (their panels), What's new, Help docs and Get support
 *        (none of them has a rail button).
 * WHY:   Pure, so what the bar offers in each state is tested without the editor; the command
 *        bar (`command-bar.tsx`) gathers the state and runs the picked entry.
 */
import type { PreviewDevice } from '@/components/themes/theme-preview'

export type CommandGroup = 'add' | 'goTo' | 'do'

/** The glyph an entry shows, named; the bar maps it to an icon. */
export type CommandIcon =
  | 'add'
  | 'section'
  | 'page'
  | 'theme'
  | 'apps'
  | 'settings'
  | 'ai'
  | 'audit'
  | 'undo'
  | 'redo'
  | 'save'
  | 'publish'
  | 'preview'
  | 'device'
  | 'versions'
  | 'shortcuts'
  | 'news'
  | 'help'
  | 'support'
  | 'remove'

export type EditorCommand = {
  id: string
  group: CommandGroup
  label: string
  /** Shown on the right: where it adds, what kind of place it opens, its key. */
  hint?: string | undefined
  icon: CommandIcon
  /** An app embed's app: the bar shows its real logo instead of the glyph. */
  appId?: string | undefined
  /** Extra words the search matches besides the label. */
  keywords?: string[] | undefined
  run: () => void
}

type CommandCopy = {
  addSection: string
  after: (name: string) => string
  atEnd: string
  section: string
  page: string
  panel: string
  themeSettings: string
  appEmbeds: string
  pageSettings: string
  ai: string
  audit: string
  turnOn: (name: string) => string
  turnOff: (name: string) => string
  undo: string
  redo: string
  save: string
  publish: string
  preview: string
  device: Record<PreviewDevice, string>
  shortcuts: string
  whatsNew: string
  help: string
  support: string
  versions: string
  remove: (name: string) => string
}

export type CommandState = {
  /** Every section in Layers, header to footer. */
  sections: { key: string; name: string; select: () => void }[]
  /** The selected section's name, if any: Add says "after" it, Remove names it. */
  selected: string | null
  pages: { key: string; label: string; open: () => void }[]
  /** Theme settings groups to open (none for an imported theme: just the panel). */
  themeGroups: { key: string; label: string }[]
  embeds: { type: string; label: string; enabled: boolean; appId: string }[]
  canUndo: boolean
  canRedo: boolean
  dirty: boolean
  canPublish: boolean
  live: boolean
}

export type CommandActions = {
  addSection: () => void
  openTheme: (group: string | null) => void
  openApps: () => void
  openPageSettings: () => void
  openAi: () => void
  openAudit: () => void
  toggleEmbed: (type: string, on: boolean) => void
  undo: () => void
  redo: () => void
  save: () => void
  publish: () => void
  preview: () => void
  device: (device: PreviewDevice) => void
  versions: () => void
  shortcuts: () => void
  whatsNew: () => void
  help: () => void
  support: () => void
  removeSelected: () => void
}

const DEVICES: PreviewDevice[] = ['desktop', 'tablet', 'mobile']

/** Every entry the bar offers now, in the order it lists them. */
export function editorCommands(
  state: CommandState,
  act: CommandActions,
  copy: CommandCopy,
  mod: string,
): EditorCommand[] {
  const add: EditorCommand[] = [
    {
      id: 'add',
      group: 'add',
      label: copy.addSection,
      hint: state.selected ? copy.after(state.selected) : copy.atEnd,
      icon: 'add',
      run: act.addSection,
    },
  ]
  const goTo: EditorCommand[] = [
    ...state.sections.map((s) => ({
      id: `section:${s.key}`,
      group: 'goTo' as const,
      label: s.name,
      hint: copy.section,
      icon: 'section' as const,
      run: s.select,
    })),
    ...state.pages.map((p) => ({
      id: `page:${p.key}`,
      group: 'goTo' as const,
      label: p.label,
      hint: copy.page,
      icon: 'page' as const,
      run: p.open,
    })),
    {
      id: 'theme',
      group: 'goTo',
      label: copy.themeSettings,
      hint: copy.panel,
      icon: 'theme',
      run: () => act.openTheme(null),
    },
    ...state.themeGroups.map((g) => ({
      id: `theme:${g.key}`,
      group: 'goTo' as const,
      label: `${copy.themeSettings} › ${g.label}`,
      hint: copy.panel,
      icon: 'theme' as const,
      run: () => act.openTheme(g.label),
    })),
    {
      id: 'apps',
      group: 'goTo',
      label: copy.appEmbeds,
      hint: copy.panel,
      icon: 'apps',
      run: act.openApps,
    },
    {
      id: 'page-settings',
      group: 'goTo',
      label: copy.pageSettings,
      hint: copy.panel,
      icon: 'settings',
      run: act.openPageSettings,
    },
    { id: 'ai', group: 'goTo', label: copy.ai, hint: copy.panel, icon: 'ai', run: act.openAi },
    {
      id: 'audit',
      group: 'goTo',
      label: copy.audit,
      hint: copy.panel,
      icon: 'audit',
      run: act.openAudit,
    },
  ]
  const doing: EditorCommand[] = [
    ...state.embeds.map((e) => ({
      id: `embed:${e.type}`,
      group: 'do' as const,
      label: e.enabled ? copy.turnOff(e.label) : copy.turnOn(e.label),
      icon: 'apps' as const,
      appId: e.appId,
      keywords: [copy.appEmbeds],
      run: () => act.toggleEmbed(e.type, !e.enabled),
    })),
    ...(state.canUndo
      ? [
          {
            id: 'undo',
            group: 'do' as const,
            label: copy.undo,
            hint: `${mod} Z`,
            icon: 'undo' as const,
            run: act.undo,
          },
        ]
      : []),
    ...(state.canRedo
      ? [
          {
            id: 'redo',
            group: 'do' as const,
            label: copy.redo,
            hint: `${mod} Y`,
            icon: 'redo' as const,
            run: act.redo,
          },
        ]
      : []),
    ...(state.dirty
      ? [
          {
            id: 'save',
            group: 'do' as const,
            label: copy.save,
            hint: `${mod} S`,
            icon: 'save' as const,
            run: act.save,
          },
        ]
      : []),
    ...(!state.live && state.canPublish
      ? [
          {
            id: 'publish',
            group: 'do' as const,
            label: copy.publish,
            icon: 'publish' as const,
            run: act.publish,
          },
        ]
      : []),
    { id: 'preview', group: 'do', label: copy.preview, icon: 'preview', run: act.preview },
    ...DEVICES.map((d, i) => ({
      id: `device:${d}`,
      group: 'do' as const,
      label: copy.device[d],
      hint: String(i + 1),
      icon: 'device' as const,
      run: () => act.device(d),
    })),
    { id: 'versions', group: 'do', label: copy.versions, icon: 'versions', run: act.versions },
    {
      id: 'shortcuts',
      group: 'do',
      label: copy.shortcuts,
      hint: '?',
      icon: 'shortcuts',
      run: act.shortcuts,
    },
    { id: 'whats-new', group: 'do', label: copy.whatsNew, icon: 'news', run: act.whatsNew },
    { id: 'help', group: 'do', label: copy.help, icon: 'help', run: act.help },
    { id: 'support', group: 'do', label: copy.support, icon: 'support', run: act.support },
    ...(state.selected
      ? [
          {
            id: 'remove',
            group: 'do' as const,
            label: copy.remove(state.selected),
            hint: 'Delete',
            icon: 'remove' as const,
            run: act.removeSelected,
          },
        ]
      : []),
  ]
  return [...add, ...goTo, ...doing]
}

/** How well `text` matches every word of the search: 3 starts it, 2 starts a word, 1 inside, 0 not. */
function matchScore(text: string, words: string[]): number {
  const lower = text.toLowerCase()
  let score = 3
  for (const w of words) {
    const at = lower.indexOf(w)
    if (at < 0) return 0
    const wordStart = at === 0 || /[\s›/:(-]/.test(lower.charAt(at - 1))
    score = Math.min(score, at === 0 ? 3 : wordStart ? 2 : 1)
  }
  return score
}

/**
 * The entries a search shows, best first: titles are matched first (whole words, no fuzzy
 * letter-skipping, so "prod" never finds "Turn on Referral pop-up"); only when no title matches
 * are the hint and extra words searched.
 */
export function filterCommands(list: EditorCommand[], query: string): EditorCommand[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return list
  const byTitle = list
    .map((c, i) => ({ c, i, score: matchScore(c.label, words) }))
    .filter((m) => m.score > 0)
  if (byTitle.length) return byTitle.sort((a, b) => b.score - a.score || a.i - b.i).map((m) => m.c)
  return list.filter((c) =>
    [c.hint ?? '', ...(c.keywords ?? [])].some((text) => matchScore(text, words) > 0),
  )
}
