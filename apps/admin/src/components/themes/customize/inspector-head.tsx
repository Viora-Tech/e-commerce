'use client'

import { MoreHorizontal, X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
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
  /** The small line above the name ("Template · Home page", "Header group"); none for a block. */
  context: ReactNode
  title: string
  /** The block type's glyph before the name (Shopify's "≡ Text"); left out when not given. */
  icon?: ReactNode
  /** The ⋯ menu; left out when empty. */
  actions: InspectorAction[]
  onClose: () => void
  children?: ReactNode
}

/**
 * The right panel's head for a selected section or block (Figma 1229:163): where it sits in a
 * small line, its name, a ⋯ menu and × to close, then a short help paragraph (`children`).
 */
export default function InspectorHead({
  context,
  title,
  icon,
  actions,
  onClose,
  children,
}: InspectorHeadProps) {
  // Hooks
  const copy = useCopy(customizeContent.inspector)

  // Render logic
  const hasContext = context !== null && context !== undefined && context !== ''
  // With no line above the name, the ⋯ and × sit level with it.
  const buttonClass = cn('text-muted-foreground hover:text-foreground', hasContext && 'mt-1')

  return (
    <header className="flex shrink-0 flex-col gap-2">
      <div className={cn('flex gap-1', hasContext ? 'items-start' : 'items-center')}>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {hasContext ? (
            <div className="flex min-h-4 min-w-0 items-center text-xs leading-[1.0625rem] text-muted-foreground">
              {context}
            </div>
          ) : null}
          <div className="flex min-w-0 items-center gap-2">
            {icon}
            <h2 className="truncate text-base leading-[1.4375rem] font-semibold text-foreground">
              {title}
            </h2>
          </div>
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
      {children}
    </header>
  )
}
