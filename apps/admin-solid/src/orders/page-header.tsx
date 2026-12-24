import type { JSX } from 'solid-js'
import { Show } from 'solid-js'

/** The page heading block (apps/admin components/layout/page-header.tsx): title, line, actions. */
export default function PageHeader(props: {
  title: string
  summary?: JSX.Element
  back?: JSX.Element
  lead?: JSX.Element
  badges?: JSX.Element
  actions?: JSX.Element
}) {
  return (
    <div data-page-header="" class="flex flex-col gap-3">
      {props.back}
      <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div class="flex min-w-[min(100%,16rem)] flex-1 items-start gap-4">
          {props.lead}
          <div class="flex min-w-0 flex-col gap-1">
            <div class="flex min-w-0 items-center gap-x-3">
              <h1 title={props.title} class="min-w-0 truncate text-page-title text-ink-strong">
                {props.title}
              </h1>
              <Show when={props.badges}>
                <div class="flex shrink-0 items-center gap-1.5">{props.badges}</div>
              </Show>
            </div>
            <Show when={props.summary}>
              <div class="text-body font-normal text-muted-foreground">{props.summary}</div>
            </Show>
          </div>
        </div>
        <Show when={props.actions}>
          <div class="flex max-w-full min-w-0 flex-wrap items-center gap-2">{props.actions}</div>
        </Show>
      </div>
    </div>
  )
}
