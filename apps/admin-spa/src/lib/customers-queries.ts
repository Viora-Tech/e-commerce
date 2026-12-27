/**
 * What the Customers pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/customers/**), as React-free query options.
 */
import type { SegmentRules } from '@commerce/core/segments'
import { CUSTOMER_SEGMENTS } from '@/data/customers'
import { api } from '@/lib/api-client'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import { orGone } from './load-guards'
import { queryClient } from './query-client'
import { queryKeys } from './query-keys'
import { shellQuery } from './shell-queries'

/** The store's apps from the shell (`listApps()` in the Next pages); [] when unreadable. */
async function shellApps() {
  const data = await queryClient.ensureQueryData(shellQuery())
  return data.shell?.apps ?? []
}

/** The Customers list's first page, stats and tags for the address it opened on. */
export function customersListQuery(search: SearchParams) {
  const query = parseListQuery(search, CUSTOMER_SEGMENTS)
  const perPage = parseRowsPerPage(search.perPage)
  const input = {
    page: query.page,
    perPage,
    search: query.query || undefined,
    segment: query.status ?? undefined,
  }
  return {
    queryKey: queryKeys.customers.list(input),
    queryFn: async () => {
      const [result, stats, tags, apps] = await Promise.all([
        api.customers.list(input),
        api.customers.stats(undefined),
        api.customers.tags(undefined),
        shellApps().catch(() => []),
      ])
      const automations = apps.some((a) => a.installed && a.id === 'automations')
      return { query, perPage, result, stats, allCount: stats.total, tags, automations }
    },
  }
}

/** One customer (null when missing) and the apps that add a card to its page. */
export function customerDetailQuery(id: string) {
  return {
    queryKey: queryKeys.customers.detail(id),
    queryFn: async () => {
      const [customer, apps] = await Promise.all([
        api.customers.get({ id }).catch(orGone),
        shellApps().catch(() => []),
      ])
      const appCards = apps
        .filter((a) => a.installed && a.admin.customerDetailCard)
        .map((a) => a.id)
      return { customer: customer ?? null, appCards }
    },
  }
}

/** Every saved segment. */
export function segmentsQuery() {
  return {
    queryKey: queryKeys.customers.segments,
    queryFn: () => api.customers.segments(undefined),
  }
}

/** One segment, null when missing. */
export function segmentQuery(id: string) {
  return {
    queryKey: queryKeys.customers.segment(id),
    queryFn: async () => (await api.customers.segment({ id }).catch(orGone)) ?? null,
  }
}

const EMPTY_RULES: SegmentRules = { match: 'all', conditions: [] }

/** "Save as segment" on the customer list and the templates pass `rules` (and a `name`). */
export function newSegmentStart(search: SearchParams) {
  const raw = Array.isArray(search.rules) ? search.rules[0] : search.rules
  const name = Array.isArray(search.name) ? search.name[0] : search.name
  let rules = EMPTY_RULES
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as SegmentRules
      if (parsed.conditions) rules = parsed
    } catch {
      rules = EMPTY_RULES
    }
  }
  return { initialName: name?.slice(0, 80) ?? '', initialRules: rules }
}

/** Every company and whether the store uses contracts. */
export function companiesQuery() {
  return {
    queryKey: queryKeys.customers.companies,
    queryFn: async () => {
      const companies = await api.companies.list(undefined)
      const contracts = await api.companyContracts.settings(undefined)
      return { companies, contractsOn: contracts.enabled }
    },
  }
}

/** One company (null when missing) and its contracts overview (null while contracts are off). */
export function companyQuery(id: string) {
  return {
    queryKey: queryKeys.customers.company(id),
    queryFn: async () => {
      const company = (await api.companies.get({ id }).catch(orGone)) ?? null
      if (!company) return { company, contracts: null }
      const contracts = await api.companyContracts.overview({ companyId: id })
      return { company, contracts }
    },
  }
}

/** What a new contract for this company can choose from; null while contracts are off. */
export function contractOptionsQuery(companyId: string) {
  return {
    queryKey: queryKeys.customers.contractOptions(companyId),
    queryFn: async () => (await api.companyContracts.options({ companyId }).catch(orGone)) ?? null,
  }
}

/** One contract (null when missing); a draft also reads the options its form offers. */
export function contractQuery(companyId: string, id: string) {
  return {
    queryKey: queryKeys.customers.contract(id),
    queryFn: async () => {
      const contract = (await api.companyContracts.get({ id }).catch(orGone)) ?? null
      if (!contract || contract.companyId !== companyId) return { contract: null, options: null }
      if (contract.status !== 'draft') return { contract, options: null }
      const options = await api.companyContracts.options({ companyId })
      return { contract, options: options ?? null }
    },
  }
}
