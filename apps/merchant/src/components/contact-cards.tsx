import { type LucideIcon, Mail, MessageCircle, Phone } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { useTheme } from '@/hooks/use-theme'
import { openCall, openEmail, openWhatsapp } from '@/lib/contact'
import { useCopy } from '@/lib/copy'
import { cardShadow, ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type ContactCardsProps = { phone: string | null; email: string | null }

type Way = { key: 'call' | 'whatsapp' | 'email'; icon: LucideIcon; onPress: () => void }

const GROW = { flex: 1 } as const

/** Call, WhatsApp and Email through the phone's own apps (Figma V2); only the ways there are. */
export default function ContactCards({ phone, email }: ContactCardsProps) {
  // Hooks
  const copy = useCopy(customersCopy, customersHi)
  const { colors } = useTheme()

  // Early returns
  if (!phone && !email) return null

  // Render logic
  const { detail } = copy
  const ways: Way[] = []
  if (phone) {
    ways.push(
      { key: 'call', icon: Phone, onPress: () => openCall(phone, detail.noApp) },
      { key: 'whatsapp', icon: MessageCircle, onPress: () => openWhatsapp(phone, detail.noApp) },
    )
  }
  if (email) ways.push({ key: 'email', icon: Mail, onPress: () => openEmail(email, detail.noApp) })

  return (
    <View className="flex-row gap-[0.3125rem] rounded-tray bg-tray p-[0.3125rem]">
      {ways.map(({ key, icon: Icon, onPress }) => {
        const main = key === 'whatsapp'
        return (
          <PressScale
            key={key}
            boxStyle={GROW}
            haptic
            accessibilityRole="button"
            onPress={onPress}
            style={cardShadow(colors)}
            className="items-center gap-2 rounded-card bg-surface py-4"
          >
            <View
              className={`size-11 items-center justify-center rounded-full ${main ? 'bg-accent' : 'bg-chip'}`}
            >
              <Icon
                size={19}
                color={main ? colors['on-accent'] : colors.ink}
                strokeWidth={ICON_STROKE}
              />
            </View>
            <Text numberOfLines={1} className="font-body-medium text-note text-ink">
              {detail[key]}
            </Text>
          </PressScale>
        )
      })}
    </View>
  )
}
