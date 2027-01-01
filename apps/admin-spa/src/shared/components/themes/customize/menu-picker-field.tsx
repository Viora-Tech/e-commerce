'use client'

import { ChevronDown, ExternalLink, editorGlyphs, Plus, X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@commerce/ui/shadcn/command'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import Link from '@/components/layout/link'
import CreateMenuDialog from '@/components/navigation/create-menu-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { FIELD_CONTROL } from '@/lib/customize-field-styles'
import { refreshStoreMenus, useStoreMenus } from '@/lib/customize-store-menus'
import { routes } from '@/lib/routes'

type MenuPickerFieldProps = {
  id?: string | undefined
  value: string | undefined
  onChange: (handle: string) => void
  readOnly?: boolean | undefined
  /** What an empty field shows. A field that may be empty gets an x to clear it. */
  emptyLabel?: string | undefined
}

/** The picker's own actions under the list: shown whatever is typed in the search. */
const ACTION = 'min-w-0 justify-start gap-2 px-2 font-normal text-foreground'

/**
 * A menu setting (Figma 1307:11886): the chosen menu's name on a button that opens a list of the
 * store's menus with search and how many links each has, the chosen one ticked. Its links are
 * never edited here: "Edit <menu>" opens it in Content, Menus in a new tab, and "Create menu"
 * makes one and picks it. Saved as the menu's handle.
 */
export default function MenuPickerField({
  id,
  value,
  onChange,
  readOnly,
  emptyLabel,
}: MenuPickerFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.menuPicker)
  const store = useStoreMenus()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)

  // Event handlers
  /** Opening reads the menus again: one may have been edited in the other tab. */
  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) void refreshStoreMenus()
  }

  const handlePick = (handle: string) => {
    onChange(handle)
    setOpen(false)
  }

  const handleCreate = () => {
    setOpen(false)
    setCreating(true)
  }

  const handleCreated = (menu: { handle: string }) => {
    void refreshStoreMenus()
    onChange(menu.handle)
  }

  // Render logic
  const MenuIcon = editorGlyphs.menuDrawer
  const menus = store?.menus ?? []
  const current = menus.find((m) => m.handle === value)
  const label = current?.title ?? value

  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          id={id}
          disabled={readOnly}
          className={cn(
            FIELD_CONTROL,
            'flex min-w-0 flex-1 items-center gap-2 border border-input bg-card text-left hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
          )}
        >
          <MenuIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className={cn('min-w-0 flex-1 truncate', !label && 'text-muted-foreground')}>
            {label || emptyLabel || copy.none}
          </span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-68 max-w-[calc(100vw-2rem)] gap-0 p-0">
          <Command>
            <CommandInput placeholder={copy.search} aria-label={copy.search} />
            <CommandList>
              {store ? (
                <CommandEmpty>{copy.empty}</CommandEmpty>
              ) : (
                <p className="px-3 py-4 text-xs text-muted-foreground">{copy.loading}</p>
              )}
              <CommandGroup>
                {menus.map((m) => (
                  <CommandItem
                    key={m.id}
                    value={m.handle}
                    keywords={[m.title]}
                    data-checked={m.handle === value ? 'true' : undefined}
                    onSelect={() => handlePick(m.handle)}
                    className="data-[checked=true]:bg-muted"
                  >
                    <MenuIcon aria-hidden className="size-4 text-muted-foreground" />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{m.title}</span>
                      <span className="text-micro leading-4 text-muted-foreground">
                        {copy.links(m.items.length)}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
          {/* Outside the search, so typing never filters the actions out. */}
          <div className="mx-1 flex flex-col border-t border-border py-1">
            {current ? (
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={<Link href={routes.content.menu(current.id)} target="_blank" />}
                onClick={() => setOpen(false)}
                className={ACTION}
              >
                <ExternalLink aria-hidden className="text-muted-foreground" />
                <span className="truncate">{copy.edit(current.title)}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleCreate}
              className={ACTION}
            >
              <Plus aria-hidden className="text-muted-foreground" />
              {copy.create}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {value && emptyLabel && !readOnly ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => onChange('')}
          aria-label={copy.clear}
          title={copy.clear}
          className="text-muted-foreground"
        >
          <X aria-hidden />
        </Button>
      ) : null}
      {creating ? (
        <CreateMenuDialog open onOpenChange={setCreating} onCreated={handleCreated} />
      ) : null}
    </div>
  )
}
