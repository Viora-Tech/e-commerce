import { cn } from '@commerce/ui/lib/utils'
import type { JSX } from 'solid-js'
import { splitProps } from 'solid-js'

/* Input with the admin's field classes (packages/ui shadcn/input.tsx, default size). */
export function Input(props: JSX.InputHTMLAttributes<HTMLInputElement>) {
  const [own, rest] = splitProps(props, ['class'])
  return (
    <input
      data-slot="input"
      class={cn(
        'h-9 w-full min-w-0 rounded-md border border-input bg-input-surface px-2.5 py-1 text-base shadow-input transition-[color,border-color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 md:text-sm',
        own.class,
      )}
      {...rest}
    />
  )
}
