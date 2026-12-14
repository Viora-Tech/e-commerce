'use client'

import { siteConfig } from '@commerce/config/site'
import { FileText, Keyboard, LinkIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Kbd } from '@commerce/ui/shadcn/kbd'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { useEditorTools } from '@/lib/customize-tools'
import { EDITOR_HELP_URL } from './customize-rail'

type HelpPanelProps = {
  /** A row was used: the popover closes. */
  onDone?: (() => void) | undefined
}

const ROW = cn(
  'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-caption text-foreground hover:bg-muted [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground',
  CHROME_FOCUS,
)

/**
 * The help popover under the switcher's `?` (frame 27): Keyboard shortcuts (the `?` dialog),
 * the editor guide and support (each in a new tab), then "What's new" below a line, the newest
 * item marked with a dark dot.
 */
export default function HelpPanel({ onDone }: HelpPanelProps) {
  // Hooks
  const copy = useCopy(customizeContent.help)
  const tools = useEditorTools()

  // Helpers
  const support = `https://wa.me/${siteConfig.contact.whatsappNumber}?text=${encodeURIComponent(copy.supportGreeting)}`

  // Event handlers
  const handleShortcuts = () => {
    onDone?.()
    tools.openShortcuts()
  }

  // Render logic
  return (
    <div className="flex flex-col">
      <button type="button" onClick={handleShortcuts} className={ROW}>
        <Keyboard aria-hidden />
        <span className="flex-1">{copy.shortcuts}</span>
        <Kbd>?</Kbd>
      </button>
      <a href={EDITOR_HELP_URL} target="_blank" rel="noreferrer" onClick={onDone} className={ROW}>
        <FileText aria-hidden />
        {copy.guide}
      </a>
      <a href={support} target="_blank" rel="noreferrer" onClick={onDone} className={ROW}>
        <LinkIcon aria-hidden />
        {copy.support}
      </a>
      <div className="-mx-1 my-1 h-px bg-border" />
      <p className="px-2 pt-1 pb-1.5 text-micro text-muted-foreground">{copy.whatsNew}</p>
      <ul className="flex flex-col gap-1.5 px-2 pb-1.5">
        {copy.news.map((item, i) => (
          <li key={item} className="flex gap-2 text-xs leading-[1.0625rem] text-foreground">
            <span
              aria-hidden
              className={cn(
                'mt-1.5 size-1.5 shrink-0 rounded-full',
                i === 0 ? 'bg-foreground' : 'bg-border-strong',
              )}
            />
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
}
