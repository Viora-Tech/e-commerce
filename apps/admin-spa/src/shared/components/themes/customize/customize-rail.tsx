'use client'

import { siteConfig } from '@commerce/config/site'
import { Layers, Palette, Puzzle } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import type { ReactElement, ReactNode } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, CHROME_TRANSITION } from '@/lib/customize-chrome'
import type { RailPanel } from '@/lib/customize-panel'

type CustomizeRailProps = {
  active: RailPanel
  onChange: (panel: RailPanel) => void
}

type RailItem = 'sections' | 'theme' | 'apps'

/**
 * Shopify's switcher, and only its three panels (owner, 14 Dec): Sections, Theme settings, App
 * embeds. AI has its own top-bar button; Page settings, Audit and help sit in the ⋯ menu; pages
 * are picked in the top bar's page picker; pictures through each image setting's Select.
 */
const ITEMS: { panel: RailItem; icon: typeof Layers }[] = [
  { panel: 'sections', icon: Layers },
  { panel: 'theme', icon: Palette },
  { panel: 'apps', icon: Puzzle },
]

/** The editor's page in the merchant guide, behind Help docs. */
export const EDITOR_HELP_URL = `${siteConfig.urls.docs}/merchant-guide/online-store/website-builder`

/** Get support: the WhatsApp chat with a first line about the editor. */
export const editorSupportUrl = (greeting: string) =>
  `https://wa.me/${siteConfig.contact.whatsappNumber}?text=${encodeURIComponent(greeting)}`

/** A 2rem icon button, as the top bar's other icons; the open panel sits on a muted tile. */
const ITEM = cn(
  'flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4 [&_svg]:shrink-0',
  CHROME_TRANSITION,
  CHROME_FOCUS,
)

const ACTIVE = 'bg-muted text-foreground'

/**
 * The left panel's switcher, in the top bar's left side as Shopify's (Figma "Editor sidebars ·
 * Shopify copy", frame 10): one icon per panel, each naming itself in a tooltip under it. `/`
 * opens Add section under it (`data-rail`).
 */
export default function CustomizeRail({ active, onChange }: CustomizeRailProps) {
  // Hooks
  const copy = useCopy(customizeContent.rail)

  // Render logic
  return (
    <nav aria-label={copy.label} data-rail="" className="flex shrink-0 items-center gap-1">
      {ITEMS.map(({ panel, icon: Icon }) => (
        <RailTip
          key={panel}
          label={copy[panel]}
          trigger={
            <button
              type="button"
              onClick={() => onChange(panel)}
              aria-label={copy[panel]}
              aria-current={active === panel ? 'true' : undefined}
              className={cn(ITEM, active === panel && ACTIVE)}
            />
          }
        >
          <Icon aria-hidden weight={active === panel ? 'fill' : 'regular'} />
        </RailTip>
      ))}
    </nav>
  )
}

/** A switcher button with its name in a tooltip under it. */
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
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}
