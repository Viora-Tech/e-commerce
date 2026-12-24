import { cn } from '@commerce/ui/lib/utils'
import type { JSX } from 'solid-js'
import { Show } from 'solid-js'
import { CHIP_DOT, CHIP_OUTLINE, CHIP_SOFT, type ChipTone } from '@/components/status/tone'

/** Status chip (Figma "Badge"): Solid twin of apps/admin components/layout/status-chip.tsx. */
export function StatusChip(props: {
  tone?: ChipTone
  variant?: 'soft' | 'dot' | 'outline'
  dot?: boolean
  class?: string
  title?: string
  children: JSX.Element
}) {
  const tone = () => props.tone ?? 'neutral'
  const variant = () => props.variant ?? 'soft'
  const dot = () => (
    <span
      aria-hidden="true"
      class={cn('size-1.5 shrink-0 rounded-full', variant() === 'dot' ? CHIP_DOT[tone()] : 'bg-current')}
    />
  )
  return (
    <Show
      when={variant() !== 'dot'}
      fallback={
        <span
          title={props.title}
          class={cn('inline-flex h-5.5 items-center gap-1.5 text-period font-medium whitespace-nowrap text-foreground', props.class)}
        >
          {dot()}
          {props.children}
        </span>
      }
    >
      <span
        title={props.title}
        class={cn(
          'inline-flex h-5.5 items-center gap-1 rounded-[0.375rem] border px-2 text-period font-medium whitespace-nowrap',
          variant() === 'outline' ? CHIP_OUTLINE[tone()] : CHIP_SOFT[tone()],
          props.class,
        )}
      >
        <Show when={props.dot !== false}>{dot()}</Show>
        {props.children}
      </span>
    </Show>
  )
}
