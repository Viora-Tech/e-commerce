'use client'

import { ChevronDown, Globe, Save } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { ButtonGroup } from '@commerce/ui/shadcn/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

type SaveSplitButtonProps = {
  live: boolean
  dirty: boolean
  saving: boolean
  publishing: boolean
  /** The member may publish: the ▾ menu offers Publish on a draft theme. */
  canPublish: boolean
  /** Imported themes: files saved in Edit code, published with the next Save. */
  codeDrafts: number
  onSave: () => void
  onPublish: () => void
}

/**
 * Shopify's "Save | ▾" (Figma "Editor sidebars · Shopify copy", frame 10): Save keeps the changes
 * (on the live theme that is going live) and waits for a change; on a draft theme the ▾ holds
 * Publish, which saves first and makes the theme live. The live theme has no ▾.
 */
export default function SaveSplitButton({
  live,
  dirty,
  saving,
  publishing,
  canPublish,
  codeDrafts,
  onSave,
  onPublish,
}: SaveSplitButtonProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)

  // Render logic
  const busy = saving || publishing
  const title = codeDrafts ? copy.codeDrafts(codeDrafts) : live ? copy.saveLiveHint : undefined
  const menu = !live && canPublish

  return (
    <ButtonGroup>
      <Button loading={busy} onClick={onSave} disabled={!dirty || busy} title={title}>
        <Save aria-hidden="true" />
        {copy.save}
      </Button>
      {menu ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon"
                className="border-l border-primary-foreground/20"
                aria-label={copy.saveMenu}
                title={copy.saveMenu}
              />
            }
            disabled={busy}
          >
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem onClick={onPublish}>
              <Globe aria-hidden />
              {copy.publish}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </ButtonGroup>
  )
}
