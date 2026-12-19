import { useRouter } from 'expo-router'
import { MessageCircle, PackageOpen, Phone } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCan } from '@/hooks/use-member'
import { useTheme } from '@/hooks/use-theme'
import { openCall, openWhatsapp } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { shortDate } from '@/lib/format'
import type { SerialUnit } from '@/lib/serial-types'
import { cameInWords, claimCount, warrantyWords } from '@/lib/serial-words'
import { ICON_STROKE } from '@/lib/theme'
import AvatarInitial from './avatar-initial'
import ConfirmSheet from './confirm-sheet'
import Divider from './divider'
import IconButton from './icon-button'
import IconTile from './icon-tile'
import PillButton from './pill-button'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type SerialUnitHeroProps = { unit: SerialUnit }

/** Who has the unit, how much warranty is left, and the way to a replacement (Figma 1376:9655). */
export default function SerialUnitHero({ unit }: SerialUnitHeroProps) {
  // Hooks
  const all = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const can = useCan()
  const { colors } = useTheme()
  const [replacing, setReplacing] = useState(false)

  // Event handlers
  const handleOrder = () => {
    setReplacing(false)
    if (unit.order) router.push({ pathname: '/order/[id]', params: { id: unit.order.id } })
  }

  // Render logic
  const { unit: copy, status } = all
  const { order, customer } = unit
  const n = order?.number ?? 0
  const name = customer?.name ?? order?.customerName ?? null
  const phone = customer?.phone ?? null
  const out = unit.status === 'sold'
  const since = order?.soldAt ?? order?.placedAt
  const title = order ? (name ?? copy.customer) : out ? copy.noOrder : copy.noOne
  const sub = order
    ? since
      ? fill(copy.order, { n, date: shortDate(since) })
      : fill(copy.orderOnly, { n })
    : unit.location
      ? fill(copy.atLocation, { location: unit.location.name })
      : null
  const w = warrantyWords(unit.warranty, copy)
  const claims = claimCount(unit.life)
  const canOpenOrder = order !== null && can('orders.read')

  return (
    <TrayCard
      inset="hero"
      edge={status[unit.status]}
      gapClass="gap-3.5"
      strip={
        <View className="flex-row items-center gap-2">
          <PackageOpen size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
          <Text className="font-body text-note text-ink">{cameInWords(unit, copy)}</Text>
        </View>
      }
    >
      <View className="flex-row items-center gap-3 pt-0.5">
        {order && name ? <AvatarInitial name={name} /> : <IconTile icon={PackageOpen} />}
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="font-body-semibold text-row text-ink">
            {title}
          </Text>
          {sub ? <Text className="font-body text-small text-muted">{sub}</Text> : null}
        </View>
        {phone ? (
          <>
            <IconButton
              icon={Phone}
              label={copy.call}
              onPress={() => openCall(phone, copy.noApp)}
            />
            <IconButton
              icon={MessageCircle}
              label={copy.whatsapp}
              onPress={() => openWhatsapp(phone, copy.noApp)}
            />
          </>
        ) : null}
      </View>
      <Divider />
      <View className="gap-1.5">
        <Text className="font-body text-note text-muted">
          {w.left ? copy.warrantyLeft : copy.warranty}
        </Text>
        <Text className="font-body-semibold text-big tracking-title text-ink">{w.big}</Text>
        {w.note ? <Text className="font-body text-small text-muted">{w.note}</Text> : null}
      </View>
      <View className="flex-row flex-wrap gap-1.5">
        <StatusChip tone={w.chip.tone} label={w.chip.label} />
        {order || claims > 0 ? (
          <StatusChip
            tone={claims > 0 ? 'warn' : 'idle'}
            label={
              claims === 0
                ? copy.chips.noClaims
                : claims === 1
                  ? copy.chips.claimOne
                  : fill(copy.chips.claims, { n: claims })
            }
          />
        ) : null}
      </View>
      {canOpenOrder && out && can('orders.write') ? (
        <PillButton label={copy.replace} arrow haptic onPress={() => setReplacing(true)} />
      ) : canOpenOrder ? (
        <PillButton label={fill(copy.openOrder, { n })} arrow onPress={handleOrder} />
      ) : null}
      <ConfirmSheet
        open={replacing}
        title={copy.replaceTitle}
        body={fill(copy.replaceBody, { serial: unit.serial })}
        confirmLabel={fill(copy.replaceConfirm, { n })}
        onConfirm={handleOrder}
        onClose={() => setReplacing(false)}
      />
    </TrayCard>
  )
}
