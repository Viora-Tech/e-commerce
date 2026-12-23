import { useRouter } from 'expo-router'
import { Barcode, PackageCheck, Plus, SearchX, Tag } from 'lucide-react-native'
import { Fragment, useState } from 'react'
import { View } from 'react-native'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import NewProductSheet from '@/components/new-product-sheet'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import ProductLiveSheet, { type LiveAsk } from '@/components/product-live-sheet'
import ProductRow from '@/components/product-row'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useAskedTab } from '@/hooks/use-asked-tab'
import { useDebounced } from '@/hooks/use-debounced'
import { useCan } from '@/hooks/use-member'
import {
  type ProductsTab,
  useCanEditStock,
  useProductStats,
  useProducts,
} from '@/hooks/use-products'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, tabCount } from '@/lib/format'
import type { ProductListItem } from '@/lib/types'

const TAB_ORDER: ProductsTab[] = ['all', 'low', 'draft']
/** The server's own default, until the store's answer is in. */
const LOW_DEFAULT = 5

/** Products (Figma V2): search, filter tabs, then each product with its stock and switch. */
export default function ProductsScreen() {
  // Hooks
  const copy = useCopy(productsCopy, productsHi)
  const router = useRouter()
  const can = useCan()
  const canAddStock = useCanEditStock()
  const [tab, setTab] = useAskedTab<ProductsTab>(TAB_ORDER, 'all')
  const [typed, setTyped] = useState('')
  const search = useDebounced(typed.trim())
  const products = useProducts(tab, search)
  const stats = useProductStats()
  const [refreshing, setRefreshing] = useState(false)
  const [ask, setAsk] = useState<LiveAsk | null>(null)
  const [asking, setAsking] = useState(false)
  const [adding, setAdding] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([products.refetch(), stats.refetch()])
    setRefreshing(false)
  }

  const handleSwitch = (product: ProductListItem, live: boolean) => {
    setAsk({ id: product.id, title: product.title, live })
    setAsking(true)
  }

  // Render logic
  const s = stats.data
  const counts = { all: s?.total, low: s?.lowStock, draft: s?.draft }
  const eyebrow = !s
    ? ''
    : s.lowStock > 0
      ? fill(copy.eyebrow, { n: count(s.total), low: count(s.lowStock) })
      : fill(copy.eyebrowPlain, { n: count(s.total) })
  const options = TAB_ORDER.map((value) => ({
    value,
    label: copy.tabs[value],
    count: tabCount(counts[value]),
  }))
  const items = products.data?.pages.flatMap((p) => p.items) ?? []
  const empty = search
    ? {
        icon: SearchX,
        title: fill(copy.empty.search, { term: search }),
        body: copy.empty.searchBody,
      }
    : tab === 'low'
      ? { icon: PackageCheck, title: copy.empty.low, body: copy.empty.lowBody }
      : tab === 'draft'
        ? { icon: Tag, title: copy.empty.draft, body: copy.empty.draftBody }
        : { icon: Tag, title: copy.empty.all, body: copy.empty.allBody }

  return (
    <Screen
      header={
        <PageHeader
          eyebrow={eyebrow}
          title={copy.title}
          action={
            <View className="flex-row gap-2">
              {canAddStock ? (
                <IconButton
                  icon={Barcode}
                  label={copy.addStock}
                  onPress={() => router.push('/add-stock')}
                />
              ) : null}
              {can('products.write') ? (
                <IconButton icon={Plus} label={copy.create.open} onPress={() => setAdding(true)} />
              ) : null}
            </View>
          }
        />
      }
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      <SearchField
        value={typed}
        onChange={setTyped}
        placeholder={copy.searchPlaceholder}
        clearLabel={copy.clearSearch}
      />
      <SegmentedTabs options={options} value={tab} onChange={setTab} />
      {products.isPending ? (
        <SkeletonRows rows={6} kind="product" />
      ) : products.isError ? (
        <ErrorCard message={errorMessage(products.error)} onRetry={() => products.refetch()} />
      ) : items.length === 0 ? (
        <EmptyCard {...empty} />
      ) : (
        // Keyed by the tab, so its rows come in one after another again on a filter change; a
        // search only swaps the rows, since that happens on every pause in typing.
        <Fragment key={tab}>
          <TrayCard inset="list">
            {items.map((p, i) => (
              <StaggerItem key={p.id} index={i}>
                {i > 0 ? <Divider inset /> : null}
                <ProductRow
                  product={p}
                  lowThreshold={s?.lowStockThreshold ?? LOW_DEFAULT}
                  onSwitch={can('products.write') ? handleSwitch : undefined}
                />
              </StaggerItem>
            ))}
          </TrayCard>
        </Fragment>
      )}
      {products.hasNextPage ? (
        <PillButton
          label={copy.more}
          tone="light"
          busy={products.isFetchingNextPage}
          onPress={() => products.fetchNextPage()}
        />
      ) : null}
      <NewProductSheet open={adding} onClose={() => setAdding(false)} />
      <ProductLiveSheet ask={ask} open={asking} onClose={() => setAsking(false)} />
    </Screen>
  )
}
