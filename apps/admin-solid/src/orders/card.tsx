import { cn } from '@commerce/ui/lib/utils'
import type { JSX } from 'solid-js'
import { Show } from 'solid-js'
import { CHIP_SOFT, type ChipTone } from '@/components/status/tone'

/** Card (packages/ui shadcn/card.tsx): surface-card, 0.75rem radius, 1.25rem spacing. */
export function Card(props: { class?: string; children: JSX.Element; id?: string }) {
  return (
    <section
      id={props.id}
      data-slot="card"
      class={cn(
        'group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-lg surface-card py-(--card-spacing) text-body text-card-foreground [--card-spacing:--spacing(5)]',
        props.class,
      )}
    >
      {props.children}
    </section>
  )
}

/** The card's heading row: title on the left, an action on the right. */
export function CardHeader(props: { title: JSX.Element; action?: JSX.Element; class?: string }) {
  return (
    <div class={cn('flex min-h-8 items-center justify-between gap-3 px-(--card-spacing)', props.class)}>
      <h2 class="text-card-title">{props.title}</h2>
      <Show when={props.action}>{props.action}</Show>
    </div>
  )
}

/** A status card title: a small tinted glyph tile, then the words (components/orders/status-card-title). */
export function StatusCardTitle(props: { icon: JSX.Element; tone: ChipTone; children: JSX.Element }) {
  return (
    <span class="flex min-w-0 flex-wrap items-center gap-2">
      <span aria-hidden="true" class={cn('flex size-6 shrink-0 items-center justify-center rounded-md border [&_svg]:size-3.5', CHIP_SOFT[props.tone])}>
        {props.icon}
      </span>
      {props.children}
    </span>
  )
}
