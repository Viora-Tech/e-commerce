import { CheckIcon, ChevronsUpDown, ChevronUpIcon, ExternalLink, Globe, Store } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { createSignal, For, Show } from 'solid-js'
import { appIcon } from '@/apps/app-icons'
import { billingContent } from '@/data/billing'
import {
  APPS_GROUP,
  NAV_GROUPS,
  type NavItem,
  navigationContent,
  SALES_CHANNELS_GROUP,
  SETTINGS_GROUP,
  SETTINGS_NAV,
} from '@/data/navigation'
import { appEntryHref } from '@/lib/apps-gallery'
import { withSalesChannels } from '@/lib/nav-channels'
import { localizeNavItems, navGroupName } from '@/lib/page-names'
import { routes } from '@/lib/routes'
import { SIDEBAR_BLOCK, SIDEBAR_CONTROL, SIDEBAR_DURATION, SIDEBAR_LABEL } from '@/lib/sidebar-motion'
import { pinKey, visiblePinRows } from '@/lib/sidebar-pins'
import type { ApiResult } from '~/lib/api'
import type { api } from '~/lib/api'
import { auth, type Store as StoreOption } from '~/lib/auth'
import { locale, useCopy, useFormat } from '~/lib/copy'
import { Spinner } from '~/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '~/ui/dropdown-menu'
import NavGroupBlock from './nav-group-block'
import { NavLink } from './nav-section'
import UserMenu from './user-menu'

type Shell = ApiResult<typeof api.store.shell>
/** One installed app as `store.shell` lists it (the fields the sidebar reads). */
type ShellApp = Parameters<typeof appEntryHref>[0] & { name: string; installed: boolean; admin: { icon?: string | undefined } }

/* Figma "Store switcher" and "User": a 48px row, 32px tile or avatar (apps/admin admin-sidebar). */
export const ROW_TRIGGER = `flex h-12 w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-sm px-1.5 text-left transition-[background-color,padding] hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-sidebar-accent/60 group-data-[collapsible=icon]:px-0 ${SIDEBAR_DURATION}`

const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** The next plan up for "More room on … plan" (plans in billing copy order; none past the last). */
function nextPlanName(plan: string): string | null {
  const ids = Object.keys(billingContent.plans) as (keyof typeof billingContent.plans)[]
  const next = ids[ids.indexOf(plan as (typeof ids)[number]) + 1]
  return next ? billingContent.plans[next].name : null
}

export default function AdminSidebar(props: {
  pathname: string
  stores: StoreOption[]
  activeStoreId: string | null
  shell: Shell | undefined
  role: string | null
  can: (permission: string | undefined) => boolean
  storefrontUrl: string
  user: { name: string; email: string; image: string | null }
}) {
  const copy = useCopy(navigationContent)
  const fmt = useFormat()
  const [switching, setSwitching] = createSignal<string | null>(null)

  const active = () => props.stores.find((s) => s.id === props.activeStoreId) ?? null
  const installed = () => (props.shell?.apps ?? []).filter((a: ShellApp) => a.installed && a.id !== 'core')
  const channels = () => installed().filter((a: ShellApp) => a.admin.salesChannel).map((a: ShellApp) => a.id)
  const groups = () => withSalesChannels(NAV_GROUPS, channels())
  const channelItems = () =>
    localizeNavItems(groups().find((g) => g.label === SALES_CHANNELS_GROUP)?.items ?? [], locale)
  const appItems = (): NavItem[] =>
    installed()
      .filter((a: ShellApp) => !a.admin.salesChannel)
      .map((a: ShellApp) => ({ href: appEntryHref(a), label: a.name, icon: appIcon(a.admin.icon), appId: a.id, base: routes.apps.page(a.id) }))
  const pins = () => props.shell?.sidebarPins ?? null
  const defaults = () => channelItems().map(pinKey)
  const shown = (items: NavItem[]) =>
    visiblePinRows(items, pins(), defaults(), props.pathname).map((r) => ({ ...r.item, pinned: r.pinned }))
  /* Same counts as the Next layout: orders to ship, parcels to book, claims, unseen drafts. */
  const counts = (): Record<string, number> => {
    const s = props.shell
    if (!s) return {}
    return {
      ...(s.toShip?.orders ? { [routes.orders.list()]: s.toShip.orders } : {}),
      ...(s.toShip?.parcels ? { [routes.orders.shipments()]: s.toShip.parcels } : {}),
      ...(s.claims ? { [routes.orders.returns()]: s.claims } : {}),
      ...(s.drafts ? { [routes.orders.drafts()]: s.drafts } : {}),
    }
  }
  const usage = () => {
    const u = props.shell?.usage
    if (!u || u.unlimited) return null
    const percent = u.limit > 0 ? Math.min(100, Math.round((u.used / u.limit) * 100)) : 0
    return { used: u.used, limit: u.limit, percent, planName: nextPlanName(u.plan) }
  }

  const switchStore = async (id: string) => {
    if (switching()) return
    setSwitching(id)
    try {
      await auth.setActiveStore(id)
      // A full load, so every cache starts fresh for the new store (as the Next admin).
      window.location.assign('/orders')
    } catch {
      setSwitching(null)
    }
  }

  return (
    <div class="flex size-full flex-col bg-sidebar">
      <div class={`flex flex-col gap-0.5 px-2.5 pt-3 pb-0 transition-[padding] group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-2 ${SIDEBAR_DURATION}`}>
        <DropdownMenu placement="bottom-start">
          <DropdownMenuTrigger aria-label={copy.switchStore} class={ROW_TRIGGER}>
            <span
              aria-hidden="true"
              class={cn(
                'flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-sm',
                props.shell?.logo ? 'border border-hairline bg-card' : 'key-primary',
              )}
            >
              <Show when={props.shell?.logo} fallback={<Store class="size-4" />}>
                {(logo) => <img src={logo()} alt="" width={36} height={36} class="size-full object-contain" />}
              </Show>
            </span>
            <span class={cn('flex min-w-0 flex-1 flex-col', SIDEBAR_LABEL)}>
              <span class="truncate text-body font-semibold text-sidebar-foreground">{active()?.name ?? copy.pickStore}</span>
              <Show when={props.role}>
                <span class="truncate text-period text-muted-foreground">{props.role}</span>
              </Show>
            </span>
            <ChevronsUpDown class={cn('size-4 shrink-0 text-muted-foreground', SIDEBAR_CONTROL)} />
          </DropdownMenuTrigger>
          <DropdownMenuContent class="w-60 rounded-sm p-1">
            <DropdownMenuGroup>
              <DropdownMenuLabel class="text-period font-medium text-muted-foreground">{copy.stores}</DropdownMenuLabel>
              <For each={props.stores}>
                {(s) => (
                  <DropdownMenuItem
                    aria-current={s.id === props.activeStoreId ? 'true' : undefined}
                    disabled={switching() !== null || s.id === props.activeStoreId}
                    onSelect={() => switchStore(s.id)}
                    class={cn(s.id === props.activeStoreId && 'bg-accent font-medium text-accent-foreground data-disabled:opacity-100')}
                  >
                    <Show when={switching() === s.id} fallback={<Store class="size-4" />}>
                      <Spinner />
                    </Show>
                    <span class="min-w-0 flex-1 truncate">{s.name}</span>
                    <Show when={s.id === props.activeStoreId}>
                      <CheckIcon aria-hidden="true" class="size-4 shrink-0" />
                    </Show>
                  </DropdownMenuItem>
                )}
              </For>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLinkItem href={`http://localhost:3200${routes.selectStore()}`}>{copy.allStores}</DropdownMenuLinkItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <a
          href={props.storefrontUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={copy.openStoreAddress(hostOf(props.storefrontUrl))}
          title={copy.openStoreAddress(hostOf(props.storefrontUrl))}
          class={cn(
            'key-neutral flex h-8 items-center gap-2 rounded-sm pr-2 pl-2.5 text-caption leading-5 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            SIDEBAR_BLOCK,
          )}
        >
          <Globe class="size-3.5 shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate">{hostOf(props.storefrontUrl)}</span>
          <ExternalLink class="size-3.5 shrink-0 text-muted-foreground" />
        </a>
      </div>

      <div class="no-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto pt-0.5 group-data-[collapsible=icon]:overflow-hidden">
        <For each={groups()}>
          {(group) => {
            const label = group.label ? navGroupName(group.label, locale) : undefined
            if (group.label === SALES_CHANNELS_GROUP)
              return (
                <NavGroupBlock
                  label={label}
                  headingMenu={channelItems()}
                  items={shown(channelItems())}
                  pathname={props.pathname}
                  counts={counts()}
                  can={props.can}
                />
              )
            if (group.label === APPS_GROUP)
              return (
                <NavGroupBlock
                  label={label}
                  headingHref={routes.apps.list()}
                  items={shown(appItems())}
                  pathname={props.pathname}
                  counts={counts()}
                  can={props.can}
                />
              )
            return (
              <NavGroupBlock
                label={label}
                items={localizeNavItems(group.items, locale)}
                pathname={props.pathname}
                counts={counts()}
                can={props.can}
              />
            )
          }}
        </For>
        <NavGroupBlock
          label={navGroupName(SETTINGS_GROUP, locale)}
          items={localizeNavItems([SETTINGS_NAV], locale)}
          pathname={props.pathname}
          counts={counts()}
          can={props.can}
        />
      </div>

      <div class={`flex flex-col gap-0.5 px-2.5 pt-2 pb-3 transition-[padding] group-data-[collapsible=icon]:px-2 ${SIDEBAR_DURATION}`}>
        <Show when={usage()}>
          {(u) => (
            <div class={`flex flex-col gap-0.5 ${SIDEBAR_BLOCK}`}>
              <div class="flex flex-col gap-2 rounded-md surface-card p-3">
                <p class="text-caption leading-5 font-medium text-foreground">{copy.usage.title}</p>
                <div
                  role="progressbar"
                  aria-label={copy.usage.title}
                  aria-valuemin={0}
                  aria-valuemax={u().limit}
                  aria-valuenow={u().used}
                  class="h-2 overflow-hidden rounded-full bg-primary/20"
                >
                  <div class="h-full rounded-full bg-primary" style={{ width: `${u().percent}%` }} />
                </div>
                <p class="text-period text-muted-foreground tabular-nums">
                  {copy.usage.of(fmt.number(u().used), fmt.number(u().limit))}
                </p>
              </div>
              <Show when={u().planName}>
                {(plan) => (
                  <NavLink
                    href={routes.settings.plan()}
                    class="flex h-7 items-center gap-1.5 rounded-sm pt-2 pb-1 pl-2 text-period text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <ChevronUpIcon class="size-3.5 shrink-0" />
                    {copy.usage.moreRoom(plan())}
                  </NavLink>
                )}
              </Show>
            </div>
          )}
        </Show>
        <UserMenu
          user={props.user}
          variant="sidebar"
          triggerClass={`${ROW_TRIGGER} pt-2 pb-1`}
        />
      </div>
    </div>
  )
}

