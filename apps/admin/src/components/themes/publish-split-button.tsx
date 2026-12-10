'use client'

import type { RolloutHold } from '@commerce/core'
import { ChevronDown, CirclePlus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { ButtonGroup } from '@commerce/ui/shadcn/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import Link from '@/components/layout/link'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type PublishSplitButtonProps = {
  /** The unended rollout that will publish this theme, listed in the menu. */
  hold?: RolloutHold | undefined
  busy: boolean
  publishing: boolean
  onPublish: () => void
}

const ITEM = 'min-h-8 gap-2 rounded-md px-2.5 py-1 text-caption font-normal focus:bg-muted'

/**
 * Shopify's "Publish | ▾" on a draft theme: Publish goes live after the confirmation; the ▾
 * lists the rollout that will publish the theme ("No rollouts found" when none) and Create
 * rollout (Markets › Rollouts).
 */
export default function PublishSplitButton({
  hold,
  busy,
  publishing,
  onPublish,
}: PublishSplitButtonProps) {
  // Hooks
  const copy = useCopy(themesContent.library)

  // Render logic
  return (
    <ButtonGroup>
      <Button variant="outline" size="sm" disabled={busy} loading={publishing} onClick={onPublish}>
        {copy.publish}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="outline" size="icon-sm" aria-label={copy.publishOptions} />}
          disabled={busy}
        >
          <ChevronDown aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          {hold ? (
            <DropdownMenuItem
              className={ITEM}
              render={<Link href={routes.rollouts.detail(hold.id)} />}
            >
              {hold.name}
            </DropdownMenuItem>
          ) : (
            <p className="px-2.5 py-2 text-center text-caption text-muted-foreground">
              {copy.noRollouts}
            </p>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem className={ITEM} render={<Link href={routes.rollouts.new()} />}>
            <CirclePlus className="size-4 text-muted-foreground" aria-hidden />
            {copy.createRollout}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  )
}
