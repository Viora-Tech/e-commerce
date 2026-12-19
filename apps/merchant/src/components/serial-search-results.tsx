import { SearchX } from 'lucide-react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useSerialSearch } from '@/hooks/use-serials'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import EmptyCard from './empty-card'
import ErrorCard from './error-card'
import PillButton from './pill-button'
import SerialUnitList from './serial-unit-list'
import SkeletonRows from './skeleton-rows'

type SerialSearchResultsProps = { search: string }

/** Units that match what was typed: part of a serial, an order number or a customer. */
export default function SerialSearchResults({ search }: SerialSearchResultsProps) {
  // Hooks
  const copy = useCopy(serialsCopy, serialsHi)
  const found = useSerialSearch(search)

  // Early returns
  if (found.isPending) return <SkeletonRows rows={2} />
  if (found.isError) {
    return <ErrorCard message={errorMessage(found.error)} onRetry={() => found.refetch()} />
  }

  // Render logic
  const units = found.data.pages.flatMap((p) => p.rows)

  return units.length === 0 ? (
    <EmptyCard
      icon={SearchX}
      title={fill(copy.list.none, { q: search })}
      body={copy.list.noneBody}
    />
  ) : (
    <>
      <SerialUnitList units={units} />
      {found.hasNextPage ? (
        <PillButton
          label={copy.more}
          tone="light"
          busy={found.isFetchingNextPage}
          onPress={() => found.fetchNextPage()}
        />
      ) : null}
    </>
  )
}
