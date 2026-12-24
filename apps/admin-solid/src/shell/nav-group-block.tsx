import { ChevronRight } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { type Component, For, Show } from 'solid-js'
import type { NavItem } from '@/data/navigation'
import { SIDEBAR_DURATION, SIDEBAR_LABEL } from '@/lib/sidebar-motion'
import { Dynamic } from 'solid-js/web'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, DropdownMenuGroup } from '~/ui/dropdown-menu'
import NavSection, { NavLink } from './nav-section'

const HEADING =
  'inline-flex h-6 max-w-full items-center gap-0.5 rounded-[0.375rem] px-2 text-period font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground aria-expanded:bg-sidebar-accent/60 [&_svg]:size-3.5 [&_svg]:shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** One named group of rail entries (Workspace, Sales channels, Apps, Settings). */
export default function NavGroupBlock(props: {
  label?: string
  /** The "Apps ›" / "Sales channels ›" heading: a link to the full list. */
  headingHref?: string
  /** Or a menu of every row, pinned or not (Sales channels has no list page). */
  headingMenu?: NavItem[]
  items: NavItem[]
  pathname: string
  counts: Record<string, number>
  can: (permission: string | undefined) => boolean
}) {
  const visible = () =>
    props.items
      .filter((item) => props.can(item.permission))
      .map((item) => ({ ...item, children: item.children?.filter((c) => props.can(c.permission)) }))
  return (
    <Show when={visible().length > 0 || props.headingHref || props.headingMenu}>
      <nav
        aria-label={props.label}
        class={`flex flex-col gap-0.5 px-2.5 transition-[padding] group-data-[collapsible=icon]:px-2 ${SIDEBAR_DURATION}`}
      >
        <Show when={props.label}>
          <Show when={props.headingMenu}>
            {(menu) => (
              <div class={cn('flex pt-4 pb-0.5 group-data-[collapsible=icon]:-mb-6', SIDEBAR_LABEL, 'transition-[opacity,margin]')}>
                <DropdownMenu placement="right-start" gutter={8}>
                  <DropdownMenuTrigger class={HEADING}>
                    <span class="truncate">{props.label}</span>
                    <ChevronRight aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent class="min-w-52">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{props.label}</DropdownMenuLabel>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <For each={menu().filter((i) => props.can(i.permission))}>
                      {(item) => (
                        <NavLink href={item.href} class="flex min-h-[2.125rem] items-center gap-1.5 rounded-sm px-2 py-1.5 text-body hover:bg-primary/8 [&_svg]:size-4">
                          <Dynamic component={item.icon as Component<{ class?: string }>} class="size-4" />
                          <span class="min-w-0 flex-1 truncate">{item.label}</span>
                        </NavLink>
                      )}
                    </For>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </Show>
          <Show
            when={!props.headingMenu && props.headingHref}
            fallback={
              props.headingMenu ? null : 
              <p class={cn('px-2 pt-3.5 pb-1.5 text-period font-medium text-muted-foreground group-data-[collapsible=icon]:-mb-5', SIDEBAR_LABEL, 'transition-[opacity,margin]')}>
                {props.label}
              </p>
            }
          >
            {(href) => (
              <div class={cn('flex pt-4 pb-0.5 group-data-[collapsible=icon]:-mb-6', SIDEBAR_LABEL, 'transition-[opacity,margin]')}>
                <NavLink
                  href={href()}
                  class="inline-flex h-6 max-w-full items-center gap-0.5 rounded-[0.375rem] px-2 text-period font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
                >
                  {props.label}
                  <ChevronRight />
                </NavLink>
              </div>
            )}
          </Show>
        </Show>
        <ul class="flex flex-col gap-1">
          <For each={visible()}>
            {(item) => (
              <NavSection
                item={item}
                pathname={props.pathname}
                count={item.base && item.children?.length ? 0 : (props.counts[item.href] ?? 0)}
                counts={props.counts}
              />
            )}
          </For>
        </ul>
      </nav>
    </Show>
  )
}
