import { Check } from 'lucide-react-native'
import { ActivityIndicator, Text, View } from 'react-native'
import { storeHi } from '@/data/hi/store'
import { storeCopy } from '@/data/store'
import { useTheme } from '@/hooks/use-theme'
import type { MemberStore } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import Divider from './divider'
import PressScale from './press-scale'
import StaggerItem from './stagger-item'
import StoreLogo from './store-logo'
import TrayCard from './tray-card'

type StoreListProps = {
  stores: MemberStore[]
  activeId: string | null
  /** The store being switched to, for its spinner. */
  pendingId: string | null
  onPick: (organizationId: string) => void
}

/** The member's stores to pick from (Store switcher): logo, name, role, a tick on the open one. */
export default function StoreList({ stores, activeId, pendingId, onPick }: StoreListProps) {
  // Hooks
  const copy = useCopy(storeCopy, storeHi)
  const { colors } = useTheme()

  // Helpers
  const roleLabel = (role: string) =>
    role === 'owner' ? copy.owner : role === 'admin' ? copy.admin : copy.member

  return (
    <TrayCard inset="list">
      {stores.map((s, i) => {
        const on = s.organizationId === activeId
        return (
          <StaggerItem key={s.organizationId} index={i}>
            {i > 0 ? <Divider inset /> : null}
            <PressScale
              scale={CARD_PRESS_SCALE}
              haptic
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: !s.hasStore }}
              disabled={!s.hasStore || pendingId !== null}
              onPress={() => onPick(s.organizationId)}
              className={`flex-row items-center gap-3.5 rounded-tile p-3 active:bg-chip ${s.hasStore ? '' : 'opacity-50'}`}
            >
              <StoreLogo name={s.name} logo={s.logo} />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text numberOfLines={1} className="font-body-medium text-row text-ink">
                  {s.name}
                </Text>
                <Text numberOfLines={1} className="font-body text-small text-muted">
                  {s.hasStore ? roleLabel(s.role) : copy.notSetUp}
                </Text>
              </View>
              {pendingId === s.organizationId ? (
                <ActivityIndicator color={colors.ink} />
              ) : on ? (
                <Check size={18} color={colors.ink} strokeWidth={ICON_STROKE} />
              ) : null}
            </PressScale>
          </StaggerItem>
        )
      })}
    </TrayCard>
  )
}
