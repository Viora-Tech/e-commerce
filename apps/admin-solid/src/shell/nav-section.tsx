import { ChevronRight } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Link } from '@tanstack/solid-router'
import type { JSX } from 'solid-js'
import { type Component, createSignal, For, Show } from 'solid-js'
import { Dynamic } from 'solid-js/web'
import {
  activeChildHref,
  isSectionActive,
  isSectionLinkActive,
  type NavItem,
  navigationContent,
} from '@/data/navigation'
import { SIDEBAR_CONTROL, SIDEBAR_LABEL } from '@/lib/sidebar-motion'
import { useCopy } from '~/lib/copy'
import { isPorted } from './ported'

const FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'
/* Same classes as apps/admin components/nav-section.tsx (Figma "Sidebar menu button"). */
const ROW = `group/row relative isolate flex h-8 w-full min-w-0 items-center gap-2 overflow-hidden rounded-[0.375rem] px-2 text-body text-sidebar-foreground transition-colors hover:bg-sidebar-accent/60 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-sidebar-foreground ${FOCUS}`
const CHILD = `relative isolate flex h-7 w-full min-w-0 items-center rounded-[0.375rem] px-2 text-body text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground ${FOCUS}`
const CHILD_ACTIVE =
  'font-medium text-sidebar-foreground hover:bg-transparent before:absolute before:inset-y-1 before:-left-2.5 before:w-0.5 before:rounded-full before:bg-sidebar-foreground'

function CountPill(props: { count: number; title: string }) {
  return (
    <span
      title={props.title}
      class="flex h-4.5 min-w-5 shrink-0 items-center justify-center rounded-full bg-badge-count px-1.5 text-micro leading-3.5 font-semibold text-foreground tabular-nums group-data-[collapsible=icon]:hidden"
    >
      {props.count > 99 ? '99+' : props.count}
    </span>
  )
}

/**
 * A link to a sidebar page: ported screens move inside the app; the rest open today's admin
 * (`ported.ts`), so the rail is complete while only Orders is in Solid.
 */
export function NavLink(props: { href: string; class?: string; children: JSX.Element; 'aria-current'?: 'page' }) {
  return (
    <Show
      when={isPorted(props.href)}
      fallback={
        <a href={`http://localhost:3200${props.href}`} class={props.class} aria-current={props['aria-current']}>
          {props.children}
        </a>
      }
    >
      <Link to={props.href} class={props.class} aria-current={props['aria-current']}>
        {props.children}
      </Link>
    </Show>
  )
}

/** One rail entry: the section link, a chevron toggle when it has sub-pages, and its pages. */
export default function NavSection(props: {
  item: NavItem
  pathname: string
  count: number
  counts: Record<string, number>
}) {
  const copy = useCopy(navigationContent)
  const [override, setOverride] = createSignal<{ pathname: string; open: boolean } | null>(null)
  const children = () => props.item.children ?? []
  const sectionActive = () => isSectionActive(props.pathname, props.item)
  const linkActive = () => isSectionLinkActive(props.pathname, props.item)
  const activeHref = () => activeChildHref(props.pathname, children())
  const open = () => {
    const o = override()
    return children().length > 0 && (o?.pathname === props.pathname ? o.open : sectionActive())
  }
  const toggleLabel = () =>
    open() ? copy.collapseSection(props.item.label) : copy.expandSection(props.item.label)

  return (
    <li class="flex flex-col">
      <div class="group/pin relative">
        <NavLink
          href={props.item.href}
          aria-current={linkActive() ? 'page' : undefined}
          class={cn(ROW, linkActive() && 'font-medium hover:bg-transparent', open() && !linkActive() && 'font-medium', children().length > 0 && 'pr-9')}
        >
          <Show when={linkActive()}>
            <span
              aria-hidden="true"
              class="absolute inset-0 -z-10 rounded-[0.375rem] bg-sidebar-accent before:absolute before:inset-y-1.5 before:left-0 before:w-0.75 before:rounded-full before:bg-sidebar-foreground"
            />
          </Show>
          <Show when={!linkActive() && sectionActive()}>
            <span aria-hidden="true" class="absolute inset-0 -z-10 rounded-[0.375rem] bg-sidebar-accent" />
          </Show>
          <Dynamic component={props.item.icon as Component<{ class?: string }>} class={props.item.iconClassName} />
          <span class={cn('min-w-0 flex-1 truncate', SIDEBAR_LABEL)}>{props.item.label}</span>
          <Show when={props.count > 0}>
            <CountPill count={props.count} title={copy.countHint(props.count)} />
          </Show>
        </NavLink>
        <Show when={children().length > 0}>
          <button
            type="button"
            aria-expanded={open()}
            aria-label={toggleLabel()}
            title={toggleLabel()}
            onClick={() => setOverride({ pathname: props.pathname, open: !open() })}
            class={cn(
              'absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-[0.375rem] text-muted-foreground hover:text-sidebar-foreground',
              SIDEBAR_CONTROL,
              FOCUS,
            )}
          >
            <ChevronRight class={cn('size-4 transition-transform duration-200 ease-out motion-reduce:transition-none', open() && 'rotate-90')} />
          </button>
        </Show>
      </div>
      <Show when={open()}>
        <ul class="relative mt-1 ml-4 flex flex-col gap-0.5 overflow-hidden pl-2.5 animate-in fade-in-0 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-border group-data-[collapsible=icon]:hidden">
          <For each={children()}>
            {(child) => {
              const active = () => child.href === activeHref()
              const count = () => props.counts[child.href] ?? 0
              return (
                <li>
                  <NavLink href={child.href} aria-current={active() ? 'page' : undefined} class={cn(CHILD, active() && CHILD_ACTIVE)}>
                    <Show when={active()}>
                      <span aria-hidden="true" class="absolute inset-0 -z-10 rounded-[0.375rem] bg-sidebar-accent" />
                    </Show>
                    <span class="min-w-0 flex-1 truncate">{child.label}</span>
                    <Show when={count() > 0}>
                      <CountPill count={count()} title={copy.countHint(count())} />
                    </Show>
                  </NavLink>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>
    </li>
  )
}
