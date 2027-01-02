/**
 * What the platform console reads (apps/admin/src/app/(platform)/**): the same calls the Next
 * pages make, as React-free query options. Every read first asks the API's own guard
 * (`platform.whoami`), as `platformCallOptions` does, so the console and the API never disagree.
 */
import {
  PLATFORM_AUDIT_SOURCES,
  PLATFORM_STORE_STATES,
  RUST_HANDBACK_PERIODS,
  RUST_HANDBACK_SERVICES,
} from '@commerce/core/platform'
import { api } from '@/lib/api-client'
import { dayParam, oneOf, pageParam, textParam, uuidParam } from '@/lib/platform-params'
import { queryClient } from './query-client'
import { queryKeys } from './query-keys'

type Search = Record<string, string | string[] | undefined>

/** The staff member signed in; the call fails for anyone else. */
export function platformActorQuery() {
  return { queryKey: queryKeys.platform.actor, queryFn: () => api.platform.whoami(undefined) }
}

const guard = () => queryClient.ensureQueryData(platformActorQuery())

/** Overview: the whole platform at a glance. */
export function platformOverviewQuery() {
  return {
    queryKey: queryKeys.platform.overview,
    queryFn: async () => {
      await guard()
      return api.platform.overview(undefined)
    },
  }
}

/** The store list's filters as the address gives them. */
export function storesFilters(sp: Search) {
  return {
    q: textParam(sp.q),
    state: oneOf(sp.state, PLATFORM_STORE_STATES),
    page: pageParam(sp.page),
  }
}

export function platformStoresQuery(f: ReturnType<typeof storesFilters>) {
  return {
    queryKey: queryKeys.platform.stores(f),
    queryFn: async () => {
      await guard()
      return api.platform.stores.list({ search: f.q, state: f.state, page: f.page })
    },
  }
}

/** One store; null when the id is not one or there is no such store. */
export function platformStoreQuery(rawId: string) {
  const id = uuidParam(rawId)
  return {
    queryKey: queryKeys.platform.store(rawId),
    queryFn: async () => {
      await guard()
      if (!id) return null
      return (await api.platform.stores.get({ id }).catch(() => null)) ?? null
    },
  }
}

export function usersFilters(sp: Search) {
  return { q: textParam(sp.q), page: pageParam(sp.page) }
}

export function platformUsersQuery(f: ReturnType<typeof usersFilters>) {
  return {
    queryKey: queryKeys.platform.users(f),
    queryFn: async () => {
      await guard()
      return api.platform.users.list({ search: f.q, page: f.page })
    },
  }
}

/** The audit log's filters as the address gives them (dates kept as typed). */
export function auditFilters(sp: Search) {
  return {
    source: oneOf(sp.source, PLATFORM_AUDIT_SOURCES) ?? 'console',
    store: uuidParam(sp.store),
    actor: textParam(sp.actor),
    from: textParam(sp.from),
    to: textParam(sp.to),
    page: pageParam(sp.page),
  }
}

export function platformAuditQuery(f: ReturnType<typeof auditFilters>) {
  return {
    queryKey: queryKeys.platform.audit(f),
    queryFn: async () => {
      await guard()
      return api.platform.audit.list({
        source: f.source,
        storeId: f.store,
        actor: f.actor,
        from: dayParam(f.from),
        to: dayParam(f.to, 1),
        page: f.page,
      })
    },
  }
}

/** Rust hand-backs: the period (days, default a month) and server as the address gives them. */
export function handbacksFilters(sp: Search) {
  return {
    period: oneOf(sp.days, RUST_HANDBACK_PERIODS) ?? '30',
    service: oneOf(sp.service, RUST_HANDBACK_SERVICES),
  }
}

export function platformHandbacksQuery(f: ReturnType<typeof handbacksFilters>) {
  return {
    queryKey: queryKeys.platform.rustHandbacks(f),
    queryFn: async () => {
      await guard()
      return api.platform.rustHandbacks({ days: Number(f.period), service: f.service })
    },
  }
}

/** The storefront's Rust checkout shadow rows (last 7 days), shown above the hand-back list. */
export function platformCheckoutShadowQuery() {
  return {
    queryKey: queryKeys.platform.checkoutShadow(),
    queryFn: async () => {
      await guard()
      return api.platform.checkoutShadow()
    },
  }
}
