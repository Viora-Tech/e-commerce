import { useLocalSearchParams } from 'expo-router'
import { Globe, Package, SearchX } from 'lucide-react-native'
import { useState } from 'react'
import { Text } from 'react-native'
import ContactCards from '@/components/contact-cards'
import CustomerAddressCard from '@/components/customer-address-card'
import CustomerHeroCard from '@/components/customer-hero-card'
import CustomerOrderRow from '@/components/customer-order-row'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import HeaderMenu from '@/components/header-menu'
import OrderSkeleton from '@/components/order-skeleton'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { commonCopy } from '@/data/common'
import { customersCopy } from '@/data/customers'
import { commonHi } from '@/data/hi/common'
import { customersHi } from '@/data/hi/customers'
import { useCustomer } from '@/hooks/use-customers'
import { errorMessage } from '@/lib/auth-api'
import { openAdmin } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { customerName, monthYear } from '@/lib/customer-words'

const FIRST_ORDERS = 5
const MORE_ORDERS = 20

/** One customer (Figma V2): what they spent, how to reach them, their address and orders. */
export default function CustomerScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const copy = useCopy(customersCopy, customersHi)
  const common = useCopy(commonCopy, commonHi)
  const customer = useCustomer(id)
  const [shown, setShown] = useState(FIRST_ORDERS)
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await customer.refetch()
    setRefreshing(false)
  }

  // Render logic
  const { detail } = copy
  const c = customer.data
  const address = c?.addresses[0] ?? c?.defaultAddress ?? null
  const phone = c?.phone ?? address?.phone ?? c?.phoneSuggestion?.phone ?? null
  const orders = c?.orders ?? []
  const forbidden = (customer.error as { code?: unknown } | null)?.code === 'FORBIDDEN'

  return (
    <Screen
      header={
        <PageHeader
          back
          eyebrow={c ? fill(detail.since, { date: monthYear(c.createdAt) }) : undefined}
          title={c ? customerName(c, copy) : ''}
          action={
            c ? (
              <HeaderMenu
                title={customerName(c, copy)}
                items={[
                  {
                    key: 'browser',
                    icon: Globe,
                    label: common.openBrowser,
                    onPress: () => openAdmin(`/customers/${id}`, common.noBrowser),
                  },
                ]}
              />
            ) : undefined
          }
        />
      }
      withTabBar={false}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {customer.isPending ? <OrderSkeleton /> : null}
      {customer.isError ? (
        <ErrorCard
          message={forbidden ? copy.noAccess : errorMessage(customer.error)}
          onRetry={forbidden ? undefined : () => customer.refetch()}
        />
      ) : null}
      {customer.isSuccess && !c ? <EmptyCard icon={SearchX} title={detail.notFound} /> : null}
      {c ? (
        <>
          <StaggerItem index={0}>
            <CustomerHeroCard customer={c} />
          </StaggerItem>
          <StaggerItem index={1}>
            <ContactCards phone={phone} email={c.email} />
          </StaggerItem>
          {address ? (
            <StaggerItem index={2}>
              <CustomerAddressCard address={address} />
            </StaggerItem>
          ) : null}
          {orders.length > 0 ? (
            <>
              <Text className="px-2 pt-1 font-body-medium text-eyebrow tracking-eyebrow text-muted">
                {orders.length === 1 ? detail.latestOne : detail.latest}
              </Text>
              <TrayCard inset="list">
                {orders.slice(0, shown).map((o, i) => (
                  <StaggerItem key={o.id} index={i + 3}>
                    {i > 0 ? <Divider inset /> : null}
                    <CustomerOrderRow order={o} />
                  </StaggerItem>
                ))}
              </TrayCard>
            </>
          ) : (
            <EmptyCard icon={Package} title={detail.noOrders} />
          )}
          {orders.length > shown ? (
            <PillButton
              label={copy.more}
              tone="light"
              onPress={() => setShown(shown + MORE_ORDERS)}
            />
          ) : null}
        </>
      ) : null}
    </Screen>
  )
}
