import { Popover as PopoverPrimitive } from '@kobalte/core/popover'
import { cn } from '@commerce/ui/lib/utils'
import type { ComponentProps } from 'solid-js'
import { splitProps } from 'solid-js'

/* Popover on Kobalte with the admin's glass panel (packages/ui shadcn/popover.tsx). */
export const Popover = (props: ComponentProps<typeof PopoverPrimitive>) => <PopoverPrimitive gutter={4} {...props} />
export const PopoverTrigger = PopoverPrimitive.Trigger

export function PopoverContent(props: ComponentProps<typeof PopoverPrimitive.Content>) {
  const [own, rest] = splitProps(props, ['class'])
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        class={cn(
          'glass-popover z-50 flex w-72 flex-col gap-2.5 rounded-lg p-2.5 text-sm text-popover-foreground outline-hidden data-[expanded]:animate-in data-[expanded]:fade-in-0 data-[expanded]:zoom-in-95',
          own.class,
        )}
        {...rest}
      />
    </PopoverPrimitive.Portal>
  )
}
