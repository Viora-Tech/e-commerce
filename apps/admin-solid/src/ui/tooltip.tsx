import { Tooltip as TooltipPrimitive } from '@kobalte/core/tooltip'
import { cn } from '@commerce/ui/lib/utils'
import type { ComponentProps, JSX } from 'solid-js'
import { splitProps } from 'solid-js'

/* Tooltip on Kobalte with the admin's ink bubble (packages/ui shadcn/tooltip.tsx). */
export const Tooltip = (props: ComponentProps<typeof TooltipPrimitive>) => (
  <TooltipPrimitive openDelay={300} closeDelay={0} gutter={6} {...props} />
)
export const TooltipTrigger = TooltipPrimitive.Trigger

export function TooltipContent(props: { class?: string; children: JSX.Element }) {
  const [own, rest] = splitProps(props, ['class', 'children'])
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        class={cn(
          'z-50 inline-flex w-fit max-w-xs items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs text-background data-[expanded]:animate-in data-[expanded]:fade-in-0',
          own.class,
        )}
        {...rest}
      >
        {own.children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}
