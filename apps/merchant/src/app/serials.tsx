import { useRouter } from 'expo-router'
import { PackageOpen, ScanBarcode } from 'lucide-react-native'
import { useState } from 'react'
import IconButton from '@/components/icon-button'
import MenuRow from '@/components/menu-row'
import MissingSerials from '@/components/missing-serials'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SerialAccess from '@/components/serial-access'
import SerialSearchResults from '@/components/serial-search-results'
import TrayCard from '@/components/tray-card'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useDebounced } from '@/hooks/use-debounced'
import { useCan } from '@/hooks/use-member'
import { refreshSerials, useCanAddSerials } from '@/hooks/use-serials'
import { useCopy } from '@/lib/copy'

/**
 * Serial numbers (Store tab): look a unit up by typing or with the camera, receive a purchase
 * order, and scan the units in stock that have no serial yet.
 */
export default function SerialsScreen() {
  // Hooks
  const copy = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const can = useCan()
  const canAdd = useCanAddSerials()
  const [typed, setTyped] = useState('')
  const search = useDebounced(typed.trim())
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await refreshSerials().catch(() => undefined)
    setRefreshing(false)
  }

  // Render logic
  const canRead = can('inventory.read')

  return (
    <Screen
      withTabBar={false}
      header={
        <PageHeader
          back
          eyebrow={copy.eyebrow}
          title={copy.title}
          action={
            canRead ? (
              <IconButton
                icon={ScanBarcode}
                label={copy.list.scan}
                onPress={() => router.push('/serial-find')}
              />
            ) : undefined
          }
        />
      }
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {!canRead ? (
        <SerialAccess />
      ) : (
        <>
          <SearchField
            value={typed}
            onChange={setTyped}
            placeholder={copy.list.search}
            clearLabel={copy.list.clear}
          />
          {typed.trim() && search ? (
            <SerialSearchResults search={search} />
          ) : (
            <>
              {canAdd ? (
                <TrayCard inset="list">
                  <MenuRow
                    icon={PackageOpen}
                    label={copy.list.receive}
                    onPress={() => router.push('/purchase-orders')}
                  />
                </TrayCard>
              ) : null}
              <MissingSerials />
            </>
          )}
        </>
      )}
    </Screen>
  )
}
