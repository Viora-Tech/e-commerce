import { Users } from 'lucide-react-native'
import ComingSoon from '@/components/coming-soon'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'

/** Customers (Figma P10), still to build: opened from the Store tab. */
export default function CustomersScreen() {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)

  return (
    <Screen header={<PageHeader back title={copy.customers} />} withTabBar={false}>
      <ComingSoon icon={Users} body={copy.customersBody} />
    </Screen>
  )
}
