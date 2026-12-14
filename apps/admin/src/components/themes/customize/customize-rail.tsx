'use client'

import { siteConfig } from '@commerce/config/site'
import {
  AiIcon,
  FileText,
  HelpCircle,
  ImageIcon,
  Layers,
  Palette,
  Plus,
  Puzzle,
  Settings,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Kbd } from '@commerce/ui/shadcn/kbd'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { type ReactElement, type ReactNode, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, CHROME_TRANSITION } from '@/lib/customize-chrome'
import { anchorOf, type InsertAnchor } from '@/lib/customize-insert-context'
import type { RailPanel } from '@/lib/customize-panel'
import HelpPanel from './help-panel'

type CustomizeRailProps = {
  active: RailPanel
  onChange: (panel: RailPanel) => void
  /** The "+": opens the Add popover under it (`anchor`), Layers kept in view. */
  onAdd: (anchor: InsertAnchor) => void
}

type RailItem = 'sections' | 'add' | 'ai' | 'pages' | 'media' | 'theme' | 'apps' | 'settings'
type RailPanelItem = Exclude<RailItem, 'add'>

/**
 * The switcher's panels, left to right (Figma "Editor sidebars · Shopify copy", frame 10):
 * Shopify's three first (Sections, Theme settings, App embeds), then ours after a divider.
 * Audit has no button: it opens from the top bar's ⋯ menu.
 */
const SHOPIFY_ITEMS: { panel: RailItem; icon: typeof Plus }[] = [
  { panel: 'sections', icon: Layers },
  { panel: 'theme', icon: Palette },
  { panel: 'apps', icon: Puzzle },
]
const OUR_ITEMS: { panel: RailItem; icon: typeof Plus }[] = [
  { panel: 'add', icon: Plus },
  { panel: 'pages', icon: FileText },
  { panel: 'media', icon: ImageIcon },
  { panel: 'ai', icon: AiIcon },
  { panel: 'settings', icon: Settings },
]

/** The keys shown in a button's tooltip, for the panels that have one. */
const KEYS: Partial<Record<RailItem, string>> = { add: '/' }

/** The editor's page in the merchant guide, behind the help button. */
export const EDITOR_HELP_URL = `${siteConfig.urls.docs}/merchant-guide/online-store/website-builder`

/** A 2rem icon button, as the top bar's other icons; the open panel sits on a muted tile. */
const ITEM = cn(
  'flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4 [&_svg]:shrink-0',
  CHROME_TRANSITION,
  CHROME_FOCUS,
)

const ACTIVE = 'bg-muted text-foreground'

/**
 * The left panel's switcher, in the top bar's left side as Shopify's (Figma "Editor sidebars ·
 * Shopify copy", frame 10): one icon per panel, each naming itself (and its key, if it has
 * one) in a tooltip under it, a thin divider between Shopify's panels and ours, help last.
 */
export default function CustomizeRail({ active, onChange, onAdd }: CustomizeRailProps) {
  // Hooks
  const copy = useCopy(customizeContent.rail)
  const [helpOpen, setHelpOpen] = useState(false)

  // Render logic
  const button = (panel: RailItem, Icon: typeof Plus) =>
    panel === 'add' ? (
      // Not a panel: the Add popover opens under it (Figma 1231:163).
      <RailTip
        key={panel}
        label={copy.add}
        keys={KEYS.add}
        trigger={
          <button
            type="button"
            data-rail-add=""
            onClick={(e) => onAdd(anchorOf(e.currentTarget))}
            aria-label={copy.add}
            className={ITEM}
          />
        }
      >
        <Icon aria-hidden weight="regular" />
      </RailTip>
    ) : (
      <RailTip
        key={panel}
        label={copy[panel]}
        keys={KEYS[panel]}
        trigger={
          <button
            type="button"
            onClick={() => onChange(panel as RailPanelItem)}
            aria-label={copy[panel]}
            aria-current={active === panel ? 'true' : undefined}
            className={cn(ITEM, active === panel && ACTIVE)}
          />
        }
      >
        <Icon aria-hidden weight={active === panel ? 'fill' : 'regular'} />
      </RailTip>
    )

  return (
    <nav aria-label={copy.label} className="flex shrink-0 items-center gap-1">
      {SHOPIFY_ITEMS.map(({ panel, icon }) => button(panel, icon))}
      <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />
      {OUR_ITEMS.map(({ panel, icon }) => button(panel, icon))}
      {/* Help is a small popover, not a panel (frame 27). */}
      <Popover open={helpOpen} onOpenChange={setHelpOpen}>
        <RailTip
          label={copy.help}
          trigger={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label={copy.help}
                  className={cn(ITEM, helpOpen && ACTIVE)}
                />
              }
            />
          }
        >
          <HelpCircle aria-hidden weight={helpOpen ? 'fill' : 'regular'} />
        </RailTip>
        <PopoverContent align="end" className="w-64 gap-0 p-1">
          <HelpPanel onDone={() => setHelpOpen(false)} />
        </PopoverContent>
      </Popover>
    </nav>
  )
}

/** A switcher button with its name, and its key if it has one, in a tooltip under it. */
function RailTip({
  label,
  keys,
  trigger,
  children,
}: {
  label: string
  keys?: string | undefined
  trigger: ReactElement
  children: ReactNode
}) {
  // Render logic
  return (
    <Tooltip>
      <TooltipTrigger render={trigger}>{children}</TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-2">
        {label}
        {keys ? <Kbd>{keys}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  )
}
