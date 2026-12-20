import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useDebounced } from '@/hooks/use-debounced'
import { api } from '@/lib/api'
import { fill, useCopy } from '@/lib/copy'
import { customerName, ordersWord } from '@/lib/customer-words'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import AvatarInitial from './avatar-initial'
import ErrorCard from './error-card'
import PressScale from './press-scale'
import SearchField from './search-field'
import SkeletonRows from './skeleton-rows'
import TrayCard from './tray-card'

type CustomerFinderProps = {
  enabled: boolean
  /** One was tapped and is being read. */
  busy: boolean
  onPick: (id: string) => void
}

const SHOWN = 8

/** The latest customers, or the ones that match what is typed; a tap picks one. */
export default function CustomerFinder({ enabled, busy, onPick }: CustomerFinderProps) {
  // Hooks
  const { customer: copy } = useCopy(newOrderCopy, newOrderHi)
  const people = useCopy(customersCopy, customersHi)
  const [text, setText] = useState('')
  const search = useDebounced(text.trim())
  const found = useQuery({
    queryKey: ['customers', 'find', search],
    enabled,
    placeholderData: (before) => before,
    queryFn: () =>
      api.customers.list({
        ...(search ? { search } : { sort: 'recent' as const }),
        page: 1,
        perPage: SHOWN,
      }),
  })

  // Render logic
  const items = found.data?.items ?? []

  return (
    <>
      <SearchField
        value={text}
        placeholder={copy.search}
        clearLabel={copy.clear}
        onChange={setText}
      />
      {found.isPending ? <SkeletonRows rows={3} /> : null}
      {found.isError ? <ErrorCard onRetry={() => found.refetch()} /> : null}
      {found.isSuccess && items.length === 0 ? (
        <Text className="px-1 py-3 text-center font-body text-body text-muted">
          {search ? fill(copy.none, { q: search }) : people.empty.top}
        </Text>
      ) : null}
      {items.length > 0 ? (
        <TrayCard inset="list">
          {items.map((c) => {
            const name = customerName(c, people)
            const line = [c.city, ordersWord(c.orderCount, people)].filter(Boolean).join(' · ')
            return (
              <PressScale
                key={c.id}
                scale={CARD_PRESS_SCALE}
                accessibilityRole="button"
                accessibilityLabel={`${name}, ${line}`}
                disabled={busy}
                onPress={() => onPick(c.id)}
                className={`flex-row items-center gap-3 rounded-tile p-2.5 active:bg-chip ${busy ? 'opacity-50' : ''}`}
              >
                <AvatarInitial name={name} />
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text numberOfLines={1} className="font-body-medium text-row text-ink">
                    {name}
                  </Text>
                  <Text numberOfLines={1} className="font-body text-note text-muted">
                    {line}
                  </Text>
                </View>
              </PressScale>
            )
          })}
        </TrayCard>
      ) : null}
    </>
  )
}
