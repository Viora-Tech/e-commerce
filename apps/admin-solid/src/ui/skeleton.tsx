import { cn } from '@commerce/ui/lib/utils'

export function Skeleton(props: { class?: string }) {
  return <div data-slot="skeleton" class={cn('animate-pulse rounded-md bg-muted', props.class)} />
}
