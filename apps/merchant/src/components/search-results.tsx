import { useRouter } from 'expo-router'
import { SearchX } from 'lucide-react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { productsHi } from '@/data/hi/products'
import { searchHi } from '@/data/hi/search'
import { productsCopy } from '@/data/products'
import { searchCopy } from '@/data/search'
import { useProductStats } from '@/hooks/use-products'
import type { SearchAll, SearchKind } from '@/hooks/use-search'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { customerName, ordersWord } from '@/lib/customer-words'
import { daysAgo, money } from '@/lib/format'
import { priceRange } from '@/lib/product-words'
import { bestMatch } from '@/lib/search-match'
import AvatarInitial from './avatar-initial'
import BestMatchCard from './best-match-card'
import CustomerRow from './customer-row'
import EmptyCard from './empty-card'
import OrderRow from './order-row'
import ProductRow from './product-row'
import ProductThumb from './product-thumb'
import ReturnResultRow from './return-result-row'
import SearchGroup, { type SearchRow } from './search-group'
import StaggerItem from './stagger-item'

export type SearchFilter = 'all' | SearchKind

type SearchResultsProps = {
  term: string
  filter: SearchFilter
  /** The kinds this role may read, in the order they are shown. */
  kinds: SearchKind[]
  results: SearchAll
  onFilter: (filter: SearchFilter) => void
}

type ResultPath = '/order/[id]' | '/customer/[id]' | '/product/[id]'

/** Rows of each kind in All; the rest is behind "See all". */
const FIRST_ROWS = 4
/** The server's own default, until the store's answer is in. */
const LOW_DEFAULT = 5

const itemsOf = <T,>(data: { pages: { items: T[] }[] } | undefined): T[] =>
  data?.pages.flatMap((p) => p.items) ?? []

/** What the Search tab found (Figma V2): the best match on top, then each kind under its name. */
export default function SearchResults({
  term,
  filter,
  kinds,
  results,
  onFilter,
}: SearchResultsProps) {
  // Hooks
  const copy = useCopy(searchCopy, searchHi)
  const people = useCopy(customersCopy, customersHi)
  const goods = useCopy(productsCopy, productsHi)
  const router = useRouter()
  const stats = useProductStats()

  // Event handlers
  const handleOpen = (pathname: ResultPath, id: string) => () =>
    router.push({ pathname, params: { id } })

  // Render logic
  const low = stats.data?.lowStockThreshold ?? LOW_DEFAULT
  const orders = itemsOf(results.orders.data)
  const customers = itemsOf(results.customers.data)
  const products = itemsOf(results.products.data)
  const rows: Record<SearchKind, SearchRow[]> = {
    orders: orders.map((o) => ({
      id: o.id,
      row: <OrderRow order={o} showTime={daysAgo(o.placedAt) === 0} />,
    })),
    customers: customers.map((c) => ({ id: c.id, row: <CustomerRow customer={c} /> })),
    products: products.map((p) => ({
      id: p.id,
      row: <ProductRow product={p} lowThreshold={low} />,
    })),
    returns: itemsOf(results.returns.data).map((r) => ({
      id: r.id,
      row: <ReturnResultRow item={r} />,
    })),
  }
  const shown = filter === 'all' ? kinds : kinds.filter((k) => k === filter)
  const settled = shown.every((k) => results[k].isSuccess)

  // The best match waits for every kind, so the card never swaps for a better one later.
  const best = filter === 'all' && settled ? bestMatch(term, { orders, customers, products }) : null
  const order = best?.kind === 'order' ? orders.find((o) => o.id === best.id) : undefined
  const customer = best?.kind === 'customer' ? customers.find((c) => c.id === best.id) : undefined
  const product = best?.kind === 'product' ? products.find((p) => p.id === best.id) : undefined
  const buyer = order?.customerName ?? order?.email ?? people.unnamed
  const top = order ? (
    <BestMatchCard
      picture={<AvatarInitial name={buyer} />}
      title={`#${order.number}`}
      sub={[buyer, money(order.totalPaise)].join(' · ')}
      onPress={handleOpen('/order/[id]', order.id)}
    />
  ) : customer ? (
    <BestMatchCard
      picture={<AvatarInitial name={customerName(customer, people)} />}
      title={customerName(customer, people)}
      sub={[
        customer.city,
        ordersWord(customer.orderCount, people),
        customer.orderCount > 0 ? money(customer.spentPaise) : null,
      ]
        .filter(Boolean)
        .join(' · ')}
      phone={customer.phone}
      onPress={handleOpen('/customer/[id]', customer.id)}
    />
  ) : product ? (
    <BestMatchCard
      picture={<ProductThumb uri={product.imageUrl} />}
      title={product.title}
      sub={priceRange(product.minPricePaise, product.maxPricePaise, goods)}
      onPress={handleOpen('/product/[id]', product.id)}
    />
  ) : null

  // Early returns
  if (settled && shown.every((k) => rows[k].length === 0)) {
    return (
      <EmptyCard
        icon={SearchX}
        title={fill(filter === 'all' ? copy.none : copy.noneHere, { q: term })}
        body={filter === 'all' ? copy.noneBody : undefined}
      />
    )
  }

  return (
    <>
      {top ? (
        <StaggerItem key={best?.id} index={0}>
          {top}
        </StaggerItem>
      ) : null}
      {shown.map((kind) => {
        const query = results[kind]
        const own = rows[kind].filter((r) => r.id !== best?.id)
        const total = query.data?.pages[0]?.total ?? 0
        const all = filter === 'all'
        return (
          <SearchGroup
            key={`${filter}-${kind}`}
            title={copy.filters[kind]}
            rows={all ? own.slice(0, FIRST_ROWS) : own}
            total={total}
            loading={query.isPending}
            failed={query.isError}
            error={errorMessage(query.error)}
            onRetry={() => query.refetch()}
            onSeeAll={all && own.length > FIRST_ROWS ? () => onFilter(kind) : undefined}
            onMore={!all && query.hasNextPage ? () => query.fetchNextPage() : undefined}
            loadingMore={query.isFetchingNextPage}
          />
        )
      })}
    </>
  )
}
