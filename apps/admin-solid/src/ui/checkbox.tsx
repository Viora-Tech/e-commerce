import { Checkbox as CheckboxPrimitive } from '@kobalte/core/checkbox'
import { cn } from '@commerce/ui/lib/utils'
import { CheckIcon, MinusIcon } from '@commerce/ui/icons'
import { Show } from 'solid-js'

/* Checkbox on Kobalte with the admin's 1rem box (packages/ui shadcn/checkbox.tsx). */
export function Checkbox(props: {
  checked: boolean
  indeterminate?: boolean
  onChange: (checked: boolean) => void
  'aria-label': string
  class?: string
}) {
  return (
    <CheckboxPrimitive
      checked={props.checked}
      indeterminate={props.indeterminate}
      onChange={props.onChange}
      class={cn('inline-flex items-center', props.class)}
      onClick={(e: MouseEvent) => e.stopPropagation()}
    >
      <CheckboxPrimitive.Input aria-label={props['aria-label']} class="peer" />
      <CheckboxPrimitive.Control
        data-slot="checkbox"
        class="relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input transition-colors outline-none peer-focus-visible:border-ring peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 dark:bg-input/30 data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:text-primary-foreground data-[indeterminate]:border-primary data-[indeterminate]:bg-primary data-[indeterminate]:text-primary-foreground"
      >
        <CheckboxPrimitive.Indicator class="grid place-content-center text-current [&>svg]:size-3.5">
          <Show when={props.indeterminate} fallback={<CheckIcon />}>
            <MinusIcon />
          </Show>
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Control>
    </CheckboxPrimitive>
  )
}
