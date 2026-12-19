import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCan } from '@/hooks/use-member'
import { useCopy } from '@/lib/copy'
import { shortDate } from '@/lib/format'
import type { SerialUnit } from '@/lib/serial-types'
import { lifeWords } from '@/lib/serial-words'
import Eyebrow from './eyebrow'
import PressScale from './press-scale'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type SerialUnitLifeProps = { unit: SerialUnit }

/** Everything that happened to the unit, newest first; a return opens its page. */
export default function SerialUnitLife({ unit }: SerialUnitLifeProps) {
  // Hooks
  const { unit: copy } = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const can = useCan()

  // Render logic
  const now = unit.order
    ? { orderId: unit.order.id, name: unit.customer?.name ?? unit.order.customerName }
    : null

  return (
    <TrayCard gapClass="gap-1.5">
      <Eyebrow>{copy.life}</Eyebrow>
      <View>
        {unit.life.map((e, i) => {
          const back = e.return
          const words = (
            <View className="min-h-9 flex-row items-center gap-2.5">
              <View
                className={`size-2 rounded-full ${e.kind === 'returned' || e.kind === 'replaced' ? 'bg-dot-warn' : e.kind === 'written_off' ? 'bg-dot-idle' : 'bg-dot-ok'}`}
              />
              <Text className="min-w-0 flex-1 font-body text-body text-ink">
                {lifeWords(e, copy.events, now)}
              </Text>
              <Text className="font-body text-small text-muted">{shortDate(e.at)}</Text>
            </View>
          )
          return (
            <StaggerItem key={e.id} index={i}>
              {back && can('orders.read') ? (
                <PressScale
                  accessibilityRole="button"
                  onPress={() => router.push({ pathname: '/return/[id]', params: { id: back.id } })}
                >
                  {words}
                </PressScale>
              ) : (
                words
              )}
            </StaggerItem>
          )
        })}
      </View>
    </TrayCard>
  )
}
