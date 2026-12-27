/**
 * The admin shell's data (sidebar, store switcher, counts), built in the browser from the same
 * API calls the Next layout makes on the server: `store.shell` in one oRPC call, the stores
 * from Better Auth, the store's public origin. No React here; `toFrameProps` is the layout's
 * mapping (apps/admin/src/app/(admin)/layout.tsx) kept line for line.
 */
import { nextPlanUp } from '@commerce/core/billing'
import { billingContent } from '@/data/billing'
import { api } from '@/lib/api-client'
import { appEntryHref } from '@/lib/apps-gallery'
import { feePercent } from '@/lib/billing'
import { routes } from '@/lib/routes'
import type { Session, StoreOption } from './session'

export type Shell = Awaited<ReturnType<typeof api.store.shell>>

/** An app page's address from its manifest path (`''` is the app's first page). */
const pageHref = (appId: string, path: string) =>
  path ? routes.apps.page(appId, ...path.split('/')) : routes.apps.page(appId)

/** `store.shell` and the store origin; null parts when the member has no active store. */
export async function fetchShell(activeId: string | null) {
  if (!activeId) return { shell: null, storefrontUrl: '' }
  const [shell, storefrontUrl] = await Promise.all([
    api.store.shell(undefined).catch(() => null),
    api.store.origin(undefined).catch(() => ''),
  ])
  return { shell, storefrontUrl }
}

export function activeStoreId(session: Session): string | null {
  return session.session.activeOrganizationId ?? null
}

/** AdminFrame's props, as the Next layout builds them. */
export function toFrameProps(
  session: Session,
  stores: StoreOption[],
  shell: Shell | null,
  storefrontUrl: string,
) {
  const activeId = activeStoreId(session)
  const active = stores.find((o) => o.id === activeId) ?? null
  const apps = active ? (shell?.apps ?? []) : []
  const bars = shell?.appBars ?? {}
  const installed = apps.filter((a) => a.installed && a.id !== 'core')
  const channels = installed.filter((a) => a.admin.salesChannel).map((a) => a.id)
  const appLinks = installed
    .filter((a) => !a.admin.salesChannel)
    .map((a) => ({
      id: a.id,
      name: a.name,
      icon: a.admin.icon,
      href: appEntryHref(a),
      pages: a.admin.pages.flatMap((p) =>
        p.navLabel ? [{ href: pageHref(a.id, p.path), label: p.navLabel }] : [],
      ),
    }))
  const appCounts = Object.fromEntries(
    appLinks.flatMap((a) =>
      Object.entries(bars[a.id]?.pageCounts ?? {}).map(([path, n]) => [pageHref(a.id, path), n]),
    ),
  )
  const toShip = shell?.toShip ?? null
  const inboxUnread = channels.includes('inbox') ? (shell?.inbox?.unread ?? null) : null
  const approvals = shell ? shell.approvals.waiting + shell.approvals.outcomes : null
  const navCounts: Record<string, number> = {
    ...(active ? appCounts : {}),
    ...(active && toShip?.orders ? { [routes.orders.list()]: toShip.orders } : {}),
    ...(active && toShip?.parcels ? { [routes.orders.shipments()]: toShip.parcels } : {}),
    ...(active && shell?.claims ? { [routes.orders.returns()]: shell.claims } : {}),
    ...(inboxUnread
      ? {
          [routes.salesChannels.inbox()]: inboxUnread,
          [routes.salesChannels.inboxConversations()]: inboxUnread,
        }
      : {}),
    ...(active && shell?.drafts ? { [routes.orders.drafts()]: shell.drafts } : {}),
    ...(active && approvals ? { [routes.settings.home()]: approvals } : {}),
  }
  const plan = shell?.usage ?? null
  const nextUp = plan ? nextPlanUp(plan.plan) : null
  return {
    active,
    frame: {
      user: {
        name: session.user.name,
        email: session.user.email,
        image: session.user.image ?? null,
      },
      stores,
      activeStoreId: active?.id ?? null,
      storefrontUrl,
      apps: appLinks,
      logoUrl: active ? (shell?.logo ?? null) : null,
      channels,
      pins: active ? (shell?.sidebarPins ?? null) : null,
      navCounts,
      usage:
        active && plan && !plan.unlimited
          ? {
              used: plan.used,
              limit: plan.limit,
              feePercent: plan.status === 'trialing' ? '0' : feePercent(plan.feeBasisPoints),
              planName: nextUp ? billingContent.plans[nextUp].name : null,
            }
          : undefined,
      // Test-server only in the Next admin (BUG_REPORTS_ENABLED); off in the SPA for now.
      bugReports: false,
      bugReportsPublic: false,
    },
  }
}
