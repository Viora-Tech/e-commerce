import { DropdownMenu as Menu } from '@kobalte/core/dropdown-menu'
import { cn } from '@commerce/ui/lib/utils'
import type { ComponentProps, JSX } from 'solid-js'
import { splitProps } from 'solid-js'

/*
 * DropdownMenu on Kobalte (shadcn-solid's structure, MIT) with the admin's classes from
 * packages/ui/src/components/shadcn/dropdown-menu.tsx (glass popover, 2.125rem items).
 */
export const DropdownMenu = (props: ComponentProps<typeof Menu>) => <Menu gutter={4} {...props} />
export const DropdownMenuTrigger = Menu.Trigger
export const DropdownMenuGroup = Menu.Group
export const DropdownMenuPortal = Menu.Portal

export function DropdownMenuContent(props: ComponentProps<typeof Menu.Content>) {
  const [own, rest] = splitProps(props, ['class'])
  return (
    <Menu.Portal>
      <Menu.Content
        data-slot="dropdown-menu-content"
        class={cn(
          'glass-popover z-50 max-h-80 min-w-32 origin-(--kb-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-lg p-1.5 text-popover-foreground outline-none data-[expanded]:animate-in data-[expanded]:fade-in-0 data-[expanded]:zoom-in-95 data-[closed]:animate-out data-[closed]:fade-out-0 data-[closed]:zoom-out-95',
          own.class,
        )}
        {...rest}
      />
    </Menu.Portal>
  )
}

export function DropdownMenuLabel(props: ComponentProps<typeof Menu.GroupLabel>) {
  const [own, rest] = splitProps(props, ['class'])
  return (
    <Menu.GroupLabel
      data-slot="dropdown-menu-label"
      class={cn('block px-1.5 py-1 text-xs font-medium text-muted-foreground', own.class)}
      {...rest}
    />
  )
}

const ITEM =
  "group/dropdown-menu-item relative flex cursor-default items-center gap-1.5 min-h-[2.125rem] rounded-sm px-2 py-1.5 text-body outline-hidden select-none data-[highlighted]:bg-primary/8 data-[highlighted]:text-foreground data-[variant=destructive]:text-destructive data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

export function DropdownMenuItem(
  props: ComponentProps<typeof Menu.Item> & { variant?: 'default' | 'destructive' },
) {
  const [own, rest] = splitProps(props, ['class', 'variant'])
  return <Menu.Item data-slot="dropdown-menu-item" data-variant={own.variant} class={cn(ITEM, own.class)} {...rest} />
}

/** A menu row that is a link (Kobalte's `as`). */
export function DropdownMenuLinkItem(props: JSX.AnchorHTMLAttributes<HTMLAnchorElement> & { class?: string }) {
  const [own, rest] = splitProps(props, ['class'])
  return <Menu.Item as="a" data-slot="dropdown-menu-item" class={cn(ITEM, own.class)} {...(rest as object)} />
}

export function DropdownMenuSeparator(props: { class?: string }) {
  return <Menu.Separator class={cn('-mx-1.5 my-1.5 h-px border-0 bg-hairline', props.class)} />
}
