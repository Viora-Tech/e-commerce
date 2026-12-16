import {
  ListBulleted,
  ListNumbered,
  QuoteIcon,
  RuleIcon,
  TextBold,
  TextItalicIcon,
  TextStrikeIcon,
  TextUnderlineIcon,
} from '@commerce/ui/icons'
import type { RichtextField } from '@puckeditor/core'
import type { customizeContent } from '@/data/customize'

export type RichtextEditor = Parameters<NonNullable<RichtextField['renderMenu']>>[0]['editor']

type Command =
  | 'toggleBold'
  | 'toggleItalic'
  | 'toggleUnderline'
  | 'toggleStrike'
  | 'toggleBulletList'
  | 'toggleOrderedList'
  | 'toggleBlockquote'
  | 'setHorizontalRule'

export type RichtextControl = {
  key: keyof (typeof customizeContent)['toolbar']['formatting']
  command: Command
  /** The mark or node `isActive` reads; none for a one-off insert (a rule). */
  mark: string | null
  icon: typeof TextBold
}

const BOLD: RichtextControl = { key: 'bold', command: 'toggleBold', mark: 'bold', icon: TextBold }
const ITALIC: RichtextControl = {
  key: 'italic',
  command: 'toggleItalic',
  mark: 'italic',
  icon: TextItalicIcon,
}

/** Before the link button. */
export const MARK_CONTROLS = [BOLD, ITALIC]
/** After it, in the panel only (frame 58). */
export const LIST_CONTROLS: RichtextControl[] = [
  { key: 'bulletList', command: 'toggleBulletList', mark: 'bulletList', icon: ListBulleted },
]
/** Behind the panel's "More formatting" menu. */
export const MORE_CONTROLS: RichtextControl[] = [
  { key: 'underline', command: 'toggleUnderline', mark: 'underline', icon: TextUnderlineIcon },
  { key: 'strike', command: 'toggleStrike', mark: 'strike', icon: TextStrikeIcon },
  { key: 'orderedList', command: 'toggleOrderedList', mark: 'orderedList', icon: ListNumbered },
  { key: 'quote', command: 'toggleBlockquote', mark: 'blockquote', icon: QuoteIcon },
  { key: 'rule', command: 'setHorizontalRule', mark: null, icon: RuleIcon },
]

/** Only the commands the field's editor has: a field without lists shows no list button. */
export const availableControls = (editor: RichtextEditor, controls: RichtextControl[]) => {
  const commands = (editor?.commands ?? {}) as Record<string, unknown>
  return controls.filter((c) => typeof commands[c.command] === 'function')
}

export function runControl(editor: RichtextEditor, command: Command) {
  const chain = editor?.chain().focus() as unknown as
    | Record<string, (() => { run: () => boolean }) | undefined>
    | undefined
  chain?.[command]?.().run()
}

/** The heading levels a field allows, none when it has no headings. */
export function headingLevels(editor: RichtextEditor): number[] {
  const heading = editor?.extensionManager?.extensions.find((e) => e.name === 'heading')
  const levels = (heading?.options as { levels?: number[] } | undefined)?.levels
  return Array.isArray(levels) ? levels : []
}
