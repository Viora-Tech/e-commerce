import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Text } from 'react-native'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import StoreList from '@/components/store-list'
import { storeHi } from '@/data/hi/store'
import { storeCopy } from '@/data/store'
import { useAuth } from '@/hooks/use-auth'
import { useStores, useSwitchStore } from '@/hooks/use-stores'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'

/** The store switcher: after sign-in with several stores, and from the Store tab's card. */
export default function StoresScreen() {
  // Hooks
  const copy = useCopy(storeCopy, storeHi)
  const router = useRouter()
  const { signOut } = useAuth()
  const stores = useStores()
  const switchStore = useSwitchStore()
  const [pendingId, setPendingId] = useState<string | null>(null)

  // Event handlers
  const handlePick = (organizationId: string) => {
    if (organizationId === stores.data?.activeOrganizationId) {
      router.replace('/')
      return
    }
    setPendingId(organizationId)
    switchStore.mutate(organizationId, {
      onSuccess: () => router.replace('/'),
      onSettled: () => setPendingId(null),
    })
  }

  // Render logic
  const title = stores.data?.activeOrganizationId ? copy.switchTitle : copy.pickTitle
  const list = stores.data?.stores ?? []

  return (
    <Screen
      header={<PageHeader eyebrow={copy.switchEyebrow} title={title} />}
      withTabBar={false}
      footer={<PillButton label={copy.signOut} tone="light" onPress={() => signOut()} />}
      refreshing={stores.isRefetching}
      onRefresh={() => stores.refetch()}
    >
      {stores.isPending ? <SkeletonRows rows={2} /> : null}
      {stores.isError ? (
        <ErrorCard message={errorMessage(stores.error)} onRetry={() => stores.refetch()} />
      ) : null}
      {switchStore.isError ? <ErrorCard message={errorMessage(switchStore.error)} /> : null}
      {stores.data && list.length === 0 ? (
        <Text className="px-1.5 font-body text-body text-muted">{copy.noStores}</Text>
      ) : null}
      {list.length > 0 ? (
        <StoreList
          stores={list}
          activeId={stores.data?.activeOrganizationId ?? null}
          pendingId={pendingId}
          onPick={handlePick}
        />
      ) : null}
    </Screen>
  )
}
