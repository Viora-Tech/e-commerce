import { useRouter } from 'expo-router'
import { View } from 'react-native'
import type { SerialRow } from '@/lib/serial-types'
import Divider from './divider'
import SerialUnitRow from './serial-unit-row'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type SerialUnitListProps = {
  units: SerialRow[]
  /** "Which one is it?" when two products carry the same number. */
  edge?: string
}

/** Units to choose from; each opens its own page. */
export default function SerialUnitList({ units, edge }: SerialUnitListProps) {
  // Hooks
  const router = useRouter()

  return (
    <TrayCard inset="list" edge={edge}>
      <View className={edge ? 'pt-1.5' : ''}>
        {units.map((u, i) => (
          <StaggerItem key={u.id} index={i}>
            {i > 0 ? <Divider inset /> : null}
            <SerialUnitRow
              unit={u}
              onPress={() => router.push({ pathname: '/serial/[id]', params: { id: u.id } })}
            />
          </StaggerItem>
        ))}
      </View>
    </TrayCard>
  )
}
