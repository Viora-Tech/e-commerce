import { Tag } from 'lucide-react-native'
import ComingSoon from '@/components/coming-soon'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'

/** Products tab (Figma P4), still to build: says so in the app's own style. */
export default function ProductsScreen() {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)

  return (
    <Screen header={<PageHeader title={copy.products} />}>
      <ComingSoon icon={Tag} body={copy.productsBody} />
    </Screen>
  )
}
