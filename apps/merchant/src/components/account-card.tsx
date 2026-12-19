import { useRouter } from 'expo-router'
import { ChevronRight } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { settingsHi } from '@/data/hi/settings'
import { storeHi } from '@/data/hi/store'
import { settingsCopy } from '@/data/settings'
import { storeCopy } from '@/data/store'
import { useMember } from '@/hooks/use-member'
import { useProfile } from '@/hooks/use-profile'
import { useStores } from '@/hooks/use-stores'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import AvatarInitial from './avatar-initial'
import PressScale from './press-scale'
import SkeletonBlock from './skeleton-block'
import TrayCard from './tray-card'

/** The black card on top of Settings (Figma V2): who is signed in, their role, and the store. */
export default function AccountCard() {
  // Hooks
  const copy = useCopy(settingsCopy, settingsHi)
  const store = useCopy(storeCopy, storeHi)
  const { colors } = useTheme()
  const router = useRouter()
  const profile = useProfile()
  const member = useMember()
  const stores = useStores()

  // Render logic
  const me = profile.data
  const active = stores.data?.stores.find(
    (s) => s.organizationId === stores.data?.activeOrganizationId,
  )
  const role = member.data?.isOwner ? store.owner : member.data?.roleName
  const strip = (
    <View className="flex-1 flex-row items-center gap-2">
      <Text numberOfLines={1} className="min-w-0 flex-1 font-body-medium text-small text-ink">
        {active?.name ?? copy.switchStore}
      </Text>
      <Text className="font-body text-small text-muted">{copy.switchMeta}</Text>
      <ChevronRight size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
    </View>
  )

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      accessibilityLabel={store.switchStore}
      onPress={() => router.push('/stores')}
      className="active:opacity-90"
    >
      <TrayCard tone="night" edge={role ?? copy.account} strip={strip}>
        <View className="flex-row items-center gap-3.5 py-1">
          {me ? <AvatarInitial name={me.name || me.email} /> : null}
          <View className="min-w-0 flex-1 gap-0.5">
            {me ? (
              <>
                <Text
                  numberOfLines={1}
                  className="font-body-semibold text-name tracking-name text-on-night"
                >
                  {me.name || me.email}
                </Text>
                {me.name ? (
                  <Text numberOfLines={1} className="font-body text-small text-night-muted">
                    {me.email}
                  </Text>
                ) : null}
              </>
            ) : profile.isPending ? (
              <SkeletonBlock className="h-5 w-2/3 rounded-full" />
            ) : (
              <Text className="font-body-semibold text-name text-on-night">{copy.account}</Text>
            )}
          </View>
        </View>
      </TrayCard>
    </PressScale>
  )
}
