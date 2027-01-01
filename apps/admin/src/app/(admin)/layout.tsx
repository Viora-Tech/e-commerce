import { loadEnv, workerPublicUrl } from '@commerce/config'
import { unfinishedStore } from '@commerce/core'
import { nextPlanUp } from '@commerce/core/billing'
import { issuesArePublic } from '@commerce/core/bug-reports'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import AdminFrame from '@/components/admin-frame'
import AccentStyle from '@/components/layout/accent-style'
import RefreshNavCounts from '@/components/layout/refresh-nav-counts'
import RefreshOnFocus from '@/components/layout/refresh-on-focus'
import StorageScopeProvider from '@/components/layout/storage-scope-provider'
import WorkerUrlProvider from '@/components/layout/worker-url-provider'
import { billingContent } from '@/data/billing'
import { appEntryHref } from '@/lib/apps-gallery'
import { getSession } from '@/lib/auth'
import { feePercent } from '@/lib/billing'
import { REQUEST_PATH_HEADER } from '@/lib/csp'
import { db } from '@/lib/db'
import { routes, safeNext } from '@/lib/routes'
import {
  type AppBars,
  approvalsBadgeCount,
  inboxUnreadCount,
  listAppBars,
  listApps,
  listStores,
  liveLogoUrl,
  ordersToShipCount,
  pendingClaimsCount,
  planUsageSummary,
  sidebarPins,
  unseenDraftsCount,
} from '@/lib/shell-data'
import { storefrontOrigin } from '@/lib/storefront-origin'
import SelectStore from '@/app/(admin)/select-store/select-store'

const NO_APP_BARS: AppBars = {}

/** An app page's address from its manifest path (`''` is the app's first page). */
const pageHref = (appId: string, path: string) =>
  path ? routes.apps.page(appId, ...path.split('/')) : routes.apps.page(appId)

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await getSession()
  if (!session) {
    // Back to the page that was asked for after signing in (an App Store "Install" link).
    const asked = safeNext((await headers()).get(REQUEST_PATH_HEADER) ?? undefined)
    redirect(routes.login(asked && asked !== routes.home() ? asked : undefined))
  }

  const activeId =
    (session.session as { activeOrganizationId?: string | null }).activeOrganizationId ?? null
  // A store whose setup stopped part way (#1778): finish it in onboarding, never open its pages.
  if (activeId && (await unfinishedStore(db(), activeId, session.user.id)))
    redirect(routes.onboarding())
  // Everything else needs only the session, so it is read at once rather than one after
  // another. Store calls for a stale active id answer "no store" on their own and are dropped
  // below unless that store is one of the member's.
  const [orgs, apps, logo, storefrontUrl, toShip, plan, approvals, drafts, bars, pins, claims] =
    await Promise.all([
      listStores(),
      activeId ? listApps().catch(() => []) : [],
      activeId ? liveLogoUrl() : null,
      storefrontOrigin(),
      activeId ? ordersToShipCount() : null,
      activeId ? planUsageSummary() : null,
      activeId ? approvalsBadgeCount() : null,
      activeId ? unseenDraftsCount() : null,
      activeId ? listAppBars() : NO_APP_BARS,
      activeId ? sidebarPins() : null,
      activeId ? pendingClaimsCount() : null,
    ])
  // No store at all yet: send them to create one, which shows the invite-only
  // screen instead of the wizard when they are not allowed to sign up.
  if (orgs.length === 0) redirect(routes.onboarding())
  const active = orgs.find((o) => o.id === activeId) ?? null
  // Every installed app gets a sidebar entry under Apps (its pages, or its settings page);
  // sales channel apps (Inbox) sit under Sales channels instead.
  const installed = active ? apps.filter((a) => a.installed && a.id !== 'core') : []
  const channels = installed.filter((a) => a.admin.salesChannel).map((a) => a.id)
  const appLinks = installed
    .filter((a) => !a.admin.salesChannel)
    .map((a) => ({
      id: a.id,
      name: a.name,
      icon: a.admin.icon,
      href: appEntryHref(a),
      // Each app is its own row under Apps with its pages nested (Figma 928:10728).
      pages: a.admin.pages.flatMap((p) =>
        p.navLabel ? [{ href: pageHref(a.id, p.path), label: p.navLabel }] : [],
      ),
    }))
  // An app's page counts ("Queue 6") join the sidebar's counts, keyed by the page's address.
  const appCounts = Object.fromEntries(
    appLinks.flatMap((a) =>
      Object.entries(bars[a.id]?.pageCounts ?? {}).map(([path, n]) => [pageHref(a.id, path), n]),
    ),
  )
  const inboxUnread = channels.includes('inbox') ? await inboxUnreadCount() : null
  const navCounts: Record<string, number> = {
    ...(active ? appCounts : {}),
    // Each page's count matches its list: Orders counts orders, Shipments the To ship rows (parcels).
    ...(active && toShip?.orders ? { [routes.orders.list()]: toShip.orders } : {}),
    ...(active && toShip?.parcels ? { [routes.orders.shipments()]: toShip.parcels } : {}),
    // Warranty claims waiting for the shop's answer or test, like the Orders count.
    ...(active && claims ? { [routes.orders.returns()]: claims } : {}),
    // Unread chats on Conversations and on the Inbox row itself, so a closed Inbox still shows them.
    ...(inboxUnread
      ? {
          [routes.salesChannels.inbox()]: inboxUnread,
          [routes.salesChannels.inboxConversations()]: inboxUnread,
        }
      : {}),
    // Shoppers' unpaid checkout drafts that came in since the member last opened Drafts.
    ...(active && drafts ? { [routes.orders.drafts()]: drafts } : {}),
    // Waiting approvals and unseen outcomes of the member's own requests.
    ...(active && approvals ? { [routes.settings.home()]: approvals } : {}),
  }
  // The sidebar's brand mark reuses the storefront theme's logo when the store has set one.
  const logoUrl = active ? logo : null
  const storeOptions = orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug }))
  const nextUp = plan ? nextPlanUp(plan.plan) : null

  return (
    <>
      <AccentStyle organizationId={active?.id ?? null} />
      {/* Back on the tab after 30 s or more: the page is read again (new orders show). */}
      {active ? <RefreshOnFocus /> : null}
      {/* After a booking or invoice action: read again so the sidebar counts follow. */}
      {active ? <RefreshNavCounts /> : null}
      {/* Browser-stored conveniences (recents, badges) are kept per store and member. */}
      <StorageScopeProvider storeId={active?.id ?? null} userId={session.user.id}>
        <AdminFrame
          user={{
            name: session.user.name,
            email: session.user.email,
            image: session.user.image ?? null,
          }}
          stores={storeOptions}
          activeStoreId={active?.id ?? null}
          storefrontUrl={storefrontUrl}
          apps={appLinks}
          logoUrl={logoUrl}
          channels={channels}
          pins={active ? pins : null}
          navCounts={navCounts}
          usage={
            active && plan && !plan.unlimited
              ? {
                  used: plan.used,
                  limit: plan.limit,
                  // Trial orders carry no fee, so the card warns only once the store is paying.
                  feePercent: plan.status === 'trialing' ? '0' : feePercent(plan.feeBasisPoints),
                  // "More room on Growth plan": the next plan up (none past Scale).
                  planName: nextUp ? billingContent.plans[nextUp].name : null,
                }
              : undefined
          }
          // Test server only. A report is filed against a store, so none before one is picked.
          bugReports={loadEnv(process.env).BUG_REPORTS_ENABLED && active !== null}
          bugReportsPublic={issuesArePublic({
            issues: loadEnv(process.env).GITHUB_ISSUES_REPO,
            code: loadEnv(process.env).GITHUB_CODE_REPO,
          })}
        >
          {/* No active org yet: auto-pick it when the member belongs to exactly one store, else
            show the picker instead of letting every page below throw "Pick a store first". */}
          {active ? (
            <WorkerUrlProvider url={workerPublicUrl(loadEnv(process.env))}>
              {children}
            </WorkerUrlProvider>
          ) : (
            <SelectStore stores={storeOptions} autoSelect />
          )}
        </AdminFrame>
      </StorageScopeProvider>
    </>
  )
}
