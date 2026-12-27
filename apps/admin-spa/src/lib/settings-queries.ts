/**
 * What the Settings pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/settings/**), as React-free query options. Most Settings pages
 * read their own data in the browser and need nothing here.
 */
import { projectNextBill } from '@commerce/core/billing'
import type { BoughtApp } from '@/components/billing/apps-card'
import { api } from '@/lib/api-client'
import { mcpServerUrl } from '@/lib/mcp'
import { orGone } from './load-guards'
import { queryKeys } from './query-keys'

/** Settings › Billing and its current-cycle page (the Next `settings/billing/load.ts`). */
export function billingQuery() {
  return {
    queryKey: queryKeys.settings.billing,
    queryFn: async () => {
      const [view, paid, apps, autopay] = await Promise.all([
        api.billing.view(undefined),
        api.billing.apps(undefined),
        api.apps.list(undefined).catch(() => []),
        api.billing.autopay(undefined),
      ])
      const nextBill = projectNextBill({
        ...view,
        renewingApps: Object.entries(paid.access).flatMap(([id, a]) =>
          a.state === 'bought' && a.renews ? [id] : [],
        ),
      })
      const appNames: Record<string, string> = Object.fromEntries(
        Object.keys(paid.access).map((id) => [id, apps.find((a) => a.id === id)?.name ?? id]),
      )
      for (const b of paid.bills)
        appNames[b.pluginId] ??= apps.find((a) => a.id === b.pluginId)?.name ?? b.pluginId
      return { view, appBills: paid.bills, appNames, autopay, nextBill }
    },
  }
}

/** Settings › Billing › Billing profile: the plan view and AutoPay. */
export function billingProfileQuery() {
  return {
    queryKey: queryKeys.settings.billingProfile,
    queryFn: async () => {
      const [view, autopay] = await Promise.all([
        api.billing.view(undefined),
        api.billing.autopay(undefined),
      ])
      return { view, autopay }
    },
  }
}

/** Settings › Plan and Change plan: the plan view and the apps that cost extra. */
export function planQuery() {
  return {
    queryKey: queryKeys.settings.plan,
    queryFn: async () => {
      const [view, paid, apps] = await Promise.all([
        api.billing.view(undefined),
        api.billing.apps(undefined),
        api.apps.list(undefined).catch(() => []),
      ])
      // Every app that costs extra below a plan (Figma 931:9997): included, bought, or to buy.
      const bought: BoughtApp[] = Object.entries(paid.access).map(([id, access]) => ({
        id,
        name: apps.find((a) => a.id === id)?.name ?? id,
        access: access.state === 'bought' ? access : null,
        status: access,
        due: paid.bills.find((b) => b.pluginId === id && b.status === 'due') ?? null,
      }))
      // Bought apps by name: "EMI & pay later stops billing separately" on the confirm.
      const boughtApps: Record<string, string> = Object.fromEntries(
        Object.entries(paid.access).flatMap(([id, a]) =>
          a.state === 'bought' ? [[id, apps.find((x) => x.id === id)?.name ?? id]] : [],
        ),
      )
      return { view, bought, boughtApps }
    },
  }
}

/** Every domain of the store and the server's domain setup (null where domains are off). */
export function domainsQuery() {
  return {
    queryKey: queryKeys.settings.domains,
    queryFn: async () => {
      const [domains, config] = await Promise.all([
        api.domains.list(undefined),
        api.store.serverConfig(undefined),
      ])
      return { domains, config: config.domains ?? null }
    },
  }
}

/** Locations, GST registrations and invoice settings (`businessGst.get`). */
export function businessGstQuery() {
  return {
    queryKey: queryKeys.settings.businessGst,
    queryFn: () => api.businessGst.get(undefined),
  }
}

/** The store's API access overview (MCP activity reads just this). */
export function mcpOverviewQuery() {
  return {
    queryKey: queryKeys.settings.mcpOverview,
    queryFn: () => api.apiAccess.overview(undefined),
  }
}

/** Settings › MCP: overview, grants and the store's MCP address (null without an admin address). */
export function mcpQuery() {
  return {
    queryKey: queryKeys.settings.mcp,
    queryFn: async () => {
      const [overview, grants, config] = await Promise.all([
        api.apiAccess.overview(undefined),
        api.apiAccess.grants(undefined),
        api.store.serverConfig(undefined),
      ])
      const serverUrl = config.adminUrl ? mcpServerUrl(config.adminUrl, overview.store.slug) : null
      return { overview, grants, serverUrl }
    },
  }
}

/** One shipping profile (null when missing) and whether other profiles have areas. */
export function shippingProfileQuery(id: string) {
  return {
    queryKey: queryKeys.settings.shippingProfile(id),
    queryFn: async () => {
      const profile = (await api.shipping.profiles.get({ id }).catch(orGone)) ?? null
      // General with no areas cannot ship once another profile has areas (`quoteProfiles`).
      const othersHaveAreas = profile?.isDefault
        ? (await api.shipping.profiles.list(undefined)).some(
            (p) => !p.isDefault && p.zones.length > 0,
          )
        : false
      return { profile, othersHaveAreas }
    },
  }
}

/** One shipping zone, null when missing. */
export function shippingZoneQuery(id: string) {
  return {
    queryKey: queryKeys.settings.shippingZone(id),
    queryFn: async () => (await api.shipping.zones.get({ id }).catch(orGone)) ?? null,
  }
}

/** Every staff role as saved now. */
export function staffRolesQuery() {
  return {
    queryKey: queryKeys.settings.staffRoles,
    queryFn: () => api.staff.roles(undefined),
    // Always the role as saved now, never an older copy (#1623).
    staleTime: 0,
  }
}

/** Store health's first check; null when it could not run (the page can run it again). */
export function storeHealthQuery() {
  return {
    queryKey: queryKeys.settings.storeHealth,
    queryFn: () => api.store.health(undefined).catch(() => null),
  }
}

/** The printed document templates, the store's details and whether the GST app is on. */
export function documentTemplatesQuery() {
  return {
    queryKey: queryKeys.settings.documentTemplates,
    queryFn: () => api.documents.templates(undefined),
  }
}
