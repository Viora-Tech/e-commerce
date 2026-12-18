import { Search } from 'lucide-react-native'
import ComingSoon from '@/components/coming-soon'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'

/** Search tab (Figma P17), still to build. */
export default function SearchScreen() {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)

  return (
    <Screen header={<PageHeader title={copy.search} />}>
      <ComingSoon icon={Search} body={copy.searchBody} />
    </Screen>
  )
}
