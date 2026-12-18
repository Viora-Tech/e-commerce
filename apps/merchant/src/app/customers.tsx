import { useRouter } from 'expo-router'
import { ChevronLeft, Users } from 'lucide-react-native'
import { Text, View } from 'react-native'
import ComingSoon from '@/components/coming-soon'
import IconButton from '@/components/icon-button'
import Screen from '@/components/screen'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'

/** Customers (Figma P10), still to build: opened from the Store tab. */
export default function CustomersScreen() {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)
  const router = useRouter()

  // Render logic
  const header = (
    <View className="flex-row items-center gap-2.5 px-5 pb-2.5 pt-3.5">
      <IconButton icon={ChevronLeft} label={copy.back} onPress={() => router.back()} />
      <Text className="font-body-semibold text-heading text-ink">{copy.customers}</Text>
    </View>
  )

  return (
    <Screen header={header} withTabBar={false}>
      <ComingSoon icon={Users} body={copy.customersBody} />
    </Screen>
  )
}
