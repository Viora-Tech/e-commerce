import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@commerce/ui/lib/utils'
import { Loader2Icon } from '@commerce/ui/icons'
import type { JSX } from 'solid-js'
import { Show, splitProps } from 'solid-js'

/*
 * Button: shadcn-solid's structure (MIT, hngngn) with the admin's own classes from
 * packages/ui/src/components/shadcn/button.tsx, so both admins draw the same keys.
 */
export const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-sm border border-transparent bg-clip-padding text-body font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,opacity,scale] duration-(--duration-press) ease-out outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 not-disabled:not-aria-disabled:not-aria-[haspopup]:active:scale-(--motion-press-scale) disabled:pointer-events-none disabled:opacity-45 data-loading:pointer-events-none data-loading:disabled:opacity-85 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'key-primary',
        'key-neutral': 'key-neutral',
        outline: 'key-neutral aria-expanded:bg-muted aria-expanded:text-foreground',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]',
        ghost:
          'hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground active:bg-muted',
        destructive: 'key-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default:
          'h-9 gap-2 rounded-sm px-4 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5',
        xs: "h-7 gap-1 rounded-sm px-2 text-xs font-medium [&_svg:not([class*='size-'])]:size-3",
        sm: 'h-8 gap-1.5 rounded-sm px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        lg: 'h-10 gap-2 px-6',
        icon: "size-9 rounded-sm [&_svg:not([class*='size-'])]:size-4",
        'icon-xs': "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-8 rounded-sm',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

export type ButtonVariants = VariantProps<typeof buttonVariants>

type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> & ButtonVariants & { loading?: boolean }

export function Button(props: ButtonProps) {
  const [own, rest] = splitProps(props, ['class', 'variant', 'size', 'loading', 'disabled', 'children', 'type'])
  return (
    <button
      type={own.type ?? 'button'}
      data-slot="button"
      data-loading={own.loading ? '' : undefined}
      aria-busy={own.loading || undefined}
      disabled={own.disabled || own.loading}
      class={cn(buttonVariants({ variant: own.variant, size: own.size }), own.class)}
      {...rest}
    >
      <Show when={own.loading}>
        <Spinner class="size-4" />
      </Show>
      {own.children}
    </button>
  )
}

/** A link drawn as a button (header actions that go somewhere). */
export function ButtonLink(props: JSX.AnchorHTMLAttributes<HTMLAnchorElement> & ButtonVariants) {
  const [own, rest] = splitProps(props, ['class', 'variant', 'size'])
  return <a data-slot="button" class={cn(buttonVariants({ variant: own.variant, size: own.size }), own.class)} {...rest} />
}

export function Spinner(props: { class?: string }) {
  return <Loader2Icon data-slot="spinner" role="status" aria-label="Loading" class={cn('size-4 animate-spin', props.class)} />
}
