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
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import type { ReactElement, ReactNode } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, CHROME_TRANSITION } from '@/lib/customize-chrome'
import { anchorOf, type InsertAnchor } from '@/lib/customize-insert-context'
import type { RailPanel } from '@/lib/customize-panel'

type CustomizeRailProps = {
  active: RailPanel
  onChange: (panel: RailPanel) => void
  /** The "+": opens the Add popover beside it (`anchor`), Layers kept in view. */
  onAdd: (anchor: InsertAnchor) => void
}

type RailItem = 'sections' | 'add' | 'ai' | 'pages' | 'media' | 'theme' | 'apps' | 'settings'
type RailPanelItem = Exclude<RailItem, 'add'>

/**
 * The rail's panels, top to bottom as in Figma 1234:163: App embeds sits after Theme settings,
 * like Shopify. Audit has no button: it opens from the top bar's ⋯ menu.
 */
const ITEMS: { panel: RailItem; icon: typeof Plus }[] = [
  { panel: 'sections', icon: Layers },
  { panel: 'add', icon: Plus },
  { panel: 'ai', icon: AiIcon },
  { panel: 'pages', icon: FileText },
  { panel: 'media', icon: ImageIcon },
  { panel: 'theme', icon: Palette },
  { panel: 'apps', icon: Puzzle },
  { panel: 'settings', icon: Settings },
]

/** The editor's page in the merchant guide, behind the rail's help button. */
export const EDITOR_HELP_URL = `${siteConfig.urls.docs}/merchant-guide/online-store/website-builder`

/*
 * The admin sidebar's icon standard (nav-section.tsx): Hugeicons at 18px in the muted
 * colour, the open one filled in the accent on its soft tile. One glyph size on a 40px target.
 */
const ITEM = cn(
  'flex size-10 items-center justify-center rounded-[0.625rem] text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-[1.125rem] [&_svg]:shrink-0',
  CHROME_TRANSITION,
  CHROME_FOCUS,
)

const ACTIVE = 'bg-primary-soft text-primary hover:bg-primary-soft hover:text-primary'

/**
 * The far-left icon rail (Figma 682:82056): the panels from the top, help pinned to the bottom.
 * Each button names itself in a tooltip on the right.
 */
export default function CustomizeRail({ active, onChange, onAdd }: CustomizeRailProps) {
  // Hooks
  const copy = useCopy(customizeContent.rail)

  // Render logic
  return (
    <nav
      aria-label={copy.label}
      className="flex w-16 shrink-0 flex-col items-center gap-3 border-r border-border bg-card py-4"
    >
      <div className="flex min-h-0 flex-1 flex-col items-center gap-3">
        {ITEMS.map(({ panel, icon: Icon }) =>
          panel === 'add' ? (
            // Not a panel: the Add popover opens beside it (Figma 1231:163).
            <RailTip
              key={panel}
              label={copy.add}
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
              <Icon aria-hidden weight="duotone" />
            </RailTip>
          ) : (
            <RailTip
              key={panel}
              label={copy[panel]}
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
              <Icon aria-hidden weight={active === panel ? 'fill' : 'duotone'} />
            </RailTip>
          ),
        )}
      </div>
      <RailTip
        label={copy.help}
        trigger={
          <button
            type="button"
            onClick={() => onChange('help')}
            aria-label={copy.help}
            aria-current={active === 'help' ? 'true' : undefined}
            className={cn(ITEM, active === 'help' && ACTIVE)}
          />
        }
      >
        <HelpCircle aria-hidden weight={active === 'help' ? 'fill' : 'duotone'} />
      </RailTip>
    </nav>
  )
}

/** A rail button with its name in a tooltip to the right. */
function RailTip({
  label,
  trigger,
  children,
}: {
  label: string
  trigger: ReactElement
  children: ReactNode
}) {
  // Render logic
  return (
    <Tooltip>
      <TooltipTrigger render={trigger}>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}
