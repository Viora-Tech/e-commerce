import { useRouter } from 'expo-router'
import { ScanBarcode, SearchX } from 'lucide-react-native'
import { useState } from 'react'
import EmptyCard from '@/components/empty-card'
import IconButton from '@/components/icon-button'
import PageHeader from '@/components/page-header'
import RecentSearches from '@/components/recent-searches'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SearchResults, { type SearchFilter } from '@/components/search-results'
import SegmentedTabs from '@/components/segmented-tabs'
import { searchHi } from '@/data/hi/search'
import { searchCopy } from '@/data/search'
import { useMember } from '@/hooks/use-member'
import { useCanEditStock } from '@/hooks/use-products'
import { useSearch } from '@/hooks/use-search'
import { fill, useCopy } from '@/lib/copy'
import { count, tabCount } from '@/lib/format'

/** Search (Figma V2): one box over orders, customers, products and returns, as you type. */
export default function SearchScreen() {
  // Hooks
  const copy = useCopy(searchCopy, searchHi)
  const router = useRouter()
  const canEditStock = useCanEditStock()
  const member = useMember()
  const [typed, setTyped] = useState('')
  const [filter, setFilter] = useState<SearchFilter>('all')
  const { term, kinds, results, totals, sum, store } = useSearch(typed)

  // Event handlers
  const handleType = (next: string) => {
    setTyped(next)
    if (!next.trim()) setFilter('all')
  }

  // Render logic
  const done = term !== '' && totals.every((t) => t !== undefined)
  const eyebrow = !done
    ? undefined
    : sum === 1
      ? copy.resultOne
      : fill(copy.results, { n: count(sum) })
  const options: { value: SearchFilter; label: string; count?: string }[] = [
    { value: 'all', label: copy.filters.all, count: done ? tabCount(sum) : undefined },
    ...kinds.map((k, i) => ({
      value: k,
      label: copy.filters[k],
      count: term ? tabCount(totals[i]) : undefined,
    })),
  ]
  const locked = member.isSuccess && kinds.length === 0

  return (
    <Screen
      header={
        <PageHeader
          eyebrow={eyebrow}
          title={copy.title}
          action={
            canEditStock ? (
              <IconButton
                icon={ScanBarcode}
                label={copy.scan}
                onPress={() => router.push('/scan')}
              />
            ) : undefined
          }
        />
      }
    >
      {locked ? (
        <EmptyCard icon={SearchX} title={copy.noAccess} />
      ) : (
        <>
          <SearchField
            value={typed}
            onChange={handleType}
            placeholder={copy.placeholder}
            clearLabel={copy.clear}
          />
          {term ? (
            <>
              <SegmentedTabs options={options} value={filter} onChange={setFilter} />
              <SearchResults
                term={term}
                filter={filter}
                kinds={kinds}
                results={results}
                onFilter={setFilter}
              />
            </>
          ) : (
            <RecentSearches store={store} onPick={handleType} />
          )}
        </>
      )}
    </Screen>
  )
}
