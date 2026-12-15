'use client'

import { MoreHorizontal, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import type { ComponentType, ReactNode } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

export type InspectorAction = {
  label: string
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  onSelect: () => void
}

type InspectorHeadProps = {
  /** A line under the head: a block's "‹ Back to Hero". None for a section. */
  context: ReactNode
  title: string
  /** Where the section sits and what it is for, shown when the pointer rests on its name. */
  tooltip?: string | undefined
  /** The section or block type's glyph before the name (Shopify's "≡ Text"). */
  icon?: ReactNode
  /** The ⋯ menu; left out when empty. */
  actions: InspectorAction[]
  onClose: () => void
  /** Notes under the head (an imported theme's source note). */
  children?: ReactNode
}

/**
 * The right panel's head for a selected section or block, Shopify's (Figma "Editor sidebars ·
 * Shopify copy", frames 7 and 9): one 3rem row with a line under it holding the type's glyph, the
 * name, a ⋯ menu and × to close. Where it sits and its help moved into the name's tooltip; a
 * block's way back to its section and any notes sit under the row.
 */
export default function InspectorHead({
  context,
  title,
  tooltip,
  icon,
  actions,
  onClose,
  children,
}: InspectorHeadProps) {
  // Hooks
  const copy = useCopy(customizeContent.inspector)

  // Render logic
  const hasContext = context !== null && context !== undefined && context !== ''
  const buttonClass = 'text-muted-foreground hover:text-foreground'

  return (
    <header className="-mx-4 -mt-4 flex shrink-0 flex-col gap-2">
      <div className="flex h-12 items-center gap-1 border-b border-border px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2" title={tooltip}>
          {icon ? <span className="flex shrink-0 text-muted-foreground">{icon}</span> : null}
          <h2 className="truncate text-sm leading-5 font-semibold text-foreground">{title}</h2>
        </div>
        {actions.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className={buttonClass}
                  aria-label={copy.more(title)}
                  title={copy.more(title)}
                >
                  <MoreHorizontal aria-hidden className="size-4" />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="min-w-44">
              {actions.map((action) => (
                <DropdownMenuItem key={action.label} onClick={action.onSelect}>
                  <action.icon aria-hidden />
                  {action.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button
          variant="ghost"
          size="icon-xs"
          className={buttonClass}
          onClick={onClose}
          aria-label={copy.close}
          title={copy.close}
        >
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      {hasContext || children ? (
        <div className="flex flex-col gap-2 px-4 pt-2">
          {hasContext ? (
            <div className="flex min-h-4 min-w-0 items-center text-xs leading-[1.0625rem] text-muted-foreground">
              {context}
            </div>
          ) : null}
          {children}
        </div>
      ) : null}
    </header>
  )
}
