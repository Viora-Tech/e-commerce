/** `@/lib/shell-data` for the SPA: the same reads, from the shell query the layout already made. */
import { queryClient } from '@spa/lib/query-client'
import { fetchStores } from '@spa/lib/session'
import { shellQuery } from '@spa/lib/shell-queries'
import { api } from '@/lib/api-client'

async function shell() {
  const data = await queryClient.ensureQueryData(shellQuery())
  if (!data.shell) throw new Error('No store picked')
  return data.shell
}

export type AppBars = NonNullable<Awaited<ReturnType<typeof shell>>['appBars']>

export const listStores = () => fetchStores()

export const storesWithApp = (appId: string) =>
  api.account.storesWithApp({ appId }).catch((): string[] => [])

export async function listApps() {
  const { apps } = await shell()
  if (!apps) throw new Error('Your role cannot read apps')
  return apps
}

export const unseenDraftsCount = () =>
  shell()
    .then((s) => s.drafts)
    .catch(() => null)
export const sidebarPins = () =>
  shell()
    .then((s) => s.sidebarPins)
    .catch(() => null)
export const ordersToShipCount = () =>
  shell()
    .then((s) => s.toShip)
    .catch(() => null)
export const pendingClaimsCount = () =>
  shell()
    .then((s) => s.claims)
    .catch(() => null)
export const approvalsBadgeCount = () =>
  shell()
    .then((s) => s.approvals.waiting + s.approvals.outcomes)
    .catch(() => null)
export const inboxUnreadCount = () =>
  shell()
    .then((s) => s.inbox?.unread ?? null)
    .catch(() => null)
export const paymentsTestMode = () =>
  shell()
    .then((s) => s.testMode)
    .catch(() => false)
export const liveLogoUrl = () =>
  shell()
    .then((s) => s.logo)
    .catch(() => null)
export const planUsageSummary = () =>
  shell()
    .then((s) => s.usage)
    .catch(() => null)
export const listAppBars = (): Promise<AppBars> =>
  shell()
    .then((s) => s.appBars ?? {})
    .catch(() => ({}))
