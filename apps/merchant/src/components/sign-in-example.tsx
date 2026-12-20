import { Text, View } from 'react-native'
import { authCopy } from '@/data/auth'
import { authHi } from '@/data/hi/auth'
import { BRAND } from '@/lib/brand-mark'
import { useCopy } from '@/lib/copy'
import BrandMark from './brand-mark'

/** What an order alert looks like (Figma V2 Log in), marked as an example: no such order exists. */
export default function SignInExample() {
  // Hooks
  const { example: copy } = useCopy(authCopy, authHi)

  return (
    <View
      accessible
      className="mt-6 flex-row items-center gap-3 rounded-field border border-white/10 bg-white/5 p-3"
    >
      <View className="size-10 items-center justify-center rounded-icon border border-white/10 bg-white/5">
        <BrandMark height={22} color={BRAND.paper} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          numberOfLines={1}
          style={{ color: BRAND.paper }}
          className="font-body-semibold text-body"
        >
          {copy.title}
        </Text>
        <Text numberOfLines={1} style={{ color: BRAND.quiet }} className="font-body text-note">
          {copy.body}
        </Text>
      </View>
      <View className="rounded-full bg-white/10 px-2.5 py-1">
        <Text style={{ color: BRAND.paper }} className="font-body-medium text-small">
          {copy.mark}
        </Text>
      </View>
    </View>
  )
}
