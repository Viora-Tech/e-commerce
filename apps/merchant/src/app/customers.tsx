import { Search, ShieldCheck, Users, X } from 'lucide-react-native'
import { Fragment, useState } from 'react'
import { Text } from 'react-native'
import CustomerRow from '@/components/customer-row'
import CustomersHeroCard from '@/components/customers-hero-card'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import RiskOrderRow from '@/components/risk-order-row'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import {
  type CustomersTab,
  useCustomerOverview,
  useCustomerStats,
  useCustomers,
  useRiskOrders,
} from '@/hooks/use-customers'
import { useDebounced } from '@/hooks/use-debounced'
import { useCan, useMember } from '@/hooks/use-member'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, tabCount } from '@/lib/format'

/** Customers (Figma V2): who came back, then the top spenders, the new ones and COD risk. */
export default function CustomersScreen() {
  // Hooks
  const copy = useCopy(customersCopy, customersHi)
  const can = useCan()
  const member = useMember()
  const [tab, setTab] = useState<CustomersTab>('top')
  const [searching, setSearching] = useState(false)
  const [typed, setTyped] = useState('')
  const search = useDebounced(typed.trim())
  const stats = useCustomerStats()
  const overview = useCustomerOverview()
  const customers = useCustomers(tab, search)
  const risk = useRiskOrders(can('orders.read'))
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([stats.refetch(), overview.refetch(), list.refetch()])
    setRefreshing(false)
  }

  const handleToggleSearch = () => {
    setSearching(!searching)
    setTyped('')
  }

  // Early returns
  if (member.isSuccess && !can('customers.read')) {
    return (
      <Screen header={<PageHeader back title={copy.title} />} withTabBar={false}>
        <EmptyCard icon={Users} title={copy.noAccess} />
      </Screen>
    )
  }

  // Render logic
  const s = stats.data
  const eyebrow = s
    ? fill(copy.eyebrow, { n: count(s.total), m: count(s.newThisMonth) })
    : undefined
  const options: { value: CustomersTab; label: string; count?: string }[] = [
    { value: 'top', label: copy.tabs.top },
    { value: 'new', label: copy.tabs.new, count: tabCount(s?.newThisMonth) },
  ]
  // The tab is there only when the server has risk scores (the COD & RTO app is installed).
  if (risk.isSuccess) {
    const total = risk.data.pages[0]?.total
    options.push({ value: 'risk', label: copy.tabs.risk, count: tabCount(total) })
  }
  const onRisk = tab === 'risk' && !search
  const list = onRisk ? risk : customers
  const rows = onRisk
    ? (risk.data?.pages.flatMap((p) => p.items) ?? []).map((o) => ({
        id: o.id,
        row: <RiskOrderRow order={o} />,
      }))
    : (customers.data?.pages.flatMap((p) => p.items) ?? []).map((c) => ({
        id: c.id,
        row: <CustomerRow customer={c} />,
      }))
  const empty = search
    ? { icon: Search, title: fill(copy.empty.search, { q: search }) }
    : tab === 'risk'
      ? { icon: ShieldCheck, title: copy.empty.risk, body: copy.empty.riskBody }
      : { icon: Users, title: copy.empty[tab] }

  return (
    <Screen
      header={
        <PageHeader
          back
          eyebrow={eyebrow}
          title={copy.title}
          action={
            <IconButton
              icon={searching ? X : Search}
              label={searching ? copy.closeSearch : copy.search}
              onPress={handleToggleSearch}
            />
          }
        />
      }
      withTabBar={false}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {searching ? (
        <SearchField
          value={typed}
          onChange={setTyped}
          placeholder={copy.searchPlaceholder}
          clearLabel={copy.clearSearch}
        />
      ) : (
        <>
          <CustomersHeroCard />
          <SegmentedTabs options={options} value={tab} onChange={setTab} />
        </>
      )}
      {onRisk && rows.length > 0 ? (
        <Text className="px-2 pt-1 font-body-medium text-eyebrow tracking-eyebrow text-muted">
          {copy.risk.note}
        </Text>
      ) : null}
      {list.isPending ? (
        <SkeletonRows rows={6} kind="person" />
      ) : list.isError ? (
        <ErrorCard message={errorMessage(list.error)} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyCard {...empty} />
      ) : (
        // Keyed by the tab, so its rows come in one after another again on a filter change.
        <Fragment key={search ? 'search' : tab}>
          <TrayCard inset="list">
            {rows.map((r, i) => (
              <StaggerItem key={r.id} index={i}>
                {i > 0 ? <Divider inset /> : null}
                {r.row}
              </StaggerItem>
            ))}
          </TrayCard>
        </Fragment>
      )}
      {list.hasNextPage ? (
        <PillButton
          label={copy.more}
          tone="light"
          busy={list.isFetchingNextPage}
          onPress={() => list.fetchNextPage()}
        />
      ) : null}
    </Screen>
  )
}
