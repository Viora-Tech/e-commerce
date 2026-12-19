import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { shipmentsHi } from '@/data/hi/shipments'
import { shipmentsCopy } from '@/data/shipments'
import { useOnce } from '@/hooks/use-once'
import { refreshShipping } from '@/hooks/use-ship'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { shortDate } from '@/lib/format'
import {
  DEFAULT_PICKUP_TIME,
  PICKUP_TIMES,
  type PickupDay,
  pickupDays,
  pickupOutcome,
  startingDay,
  timeWords,
} from '@/lib/pickup-days'
import type { PickupGroup } from '@/lib/shipment-types'
import ConfirmPanel from './confirm-panel'
import PillButton from './pill-button'
import SegmentedTabs from './segmented-tabs'

type PickupPanelProps = {
  group: PickupGroup
  /** The parcels to collect: the whole group, or the one parcel this was opened for. */
  shipmentIds: string[]
  /** The sheet around this must not close while the courier is being asked. */
  onBusy: (busy: boolean) => void
  onClose: () => void
}

const bookedDays = (group: PickupGroup) => new Set(group.pickups.map((p) => p.scheduledFor))

/** The days to pick from: today after the cut-off only when a pickup is already booked for it. */
const openDays = (group: PickupGroup) =>
  pickupDays().filter((d) => !d.pastCutoff || bookedDays(group).has(d.date))

const dayName = (d: PickupDay, copy: typeof shipmentsCopy.pickup) =>
  d.offset === 0 ? copy.today : d.offset === 1 ? copy.tomorrow : shortDate(`${d.date}T06:00:00Z`)

/** Asks a courier to collect parcels: day, time, or joining the pickup it already has that day. */
export default function PickupPanel({ group, shipmentIds, onBusy, onClose }: PickupPanelProps) {
  // Hooks
  const all = useCopy(shipmentsCopy, shipmentsHi)
  const client = useQueryClient()
  const { busy, run } = useOnce()
  const [day, setDay] = useState(() => startingDay(openDays(group), bookedDays(group)))
  const [time, setTime] = useState(DEFAULT_PICKUP_TIME)
  const [result, setResult] = useState<'booked' | 'recorded' | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** No answer came: asking again could send a second request, so only closing is left. */
  const [stuck, setStuck] = useState(false)

  // Event handlers
  const handleAsk = () =>
    run(async () => {
      setError(null)
      onBusy(true)
      try {
        const answers = await api.shipments.schedulePickup({
          shipmentIds,
          date: day,
          timeFrom: join ? join.timeFrom.slice(0, 5) : time,
          ...(join ? { joinPickupId: join.id } : {}),
        })
        const out = pickupOutcome(answers)
        if (out.kind === 'failed')
          setError(out.error ?? fill(copy.failed, { courier: group.providerLabel }))
        else setResult(out.kind)
      } catch (err) {
        const unsure = isUnsure(err)
        setStuck(unsure || isQueued(err))
        setError(
          isQueued(err)
            ? all.actions.queued
            : unsure
              ? copy.unsure
              : (errorMessage(err) ?? fill(copy.failed, { courier: group.providerLabel })),
        )
      } finally {
        onBusy(false)
      }
      refreshShipping(client).catch(() => undefined)
    })

  // Render logic
  const copy = all.pickup
  const courier = group.providerLabel
  const join = group.pickups.find((p) => p.scheduledFor === day)
  const n = shipmentIds.length
  const parcels = n === 1 ? all.parcelOne : fill(all.parcels, { n })
  const body = join
    ? fill(copy.joinBody, { courier, parcels, time: timeWords(join.timeFrom) })
    : fill(copy.body, { courier, parcels, place: group.place })

  return result ? (
    <>
      <Text
        accessibilityRole="alert"
        className="px-1 font-body-semibold text-stat tracking-name text-ink"
      >
        {fill(copy[result], { courier })}
      </Text>
      <PillButton label={copy.done} onPress={onClose} />
    </>
  ) : (
    <ConfirmPanel
      title={copy.title}
      body={body}
      confirmLabel={join ? copy.join : copy.action}
      disabled={stuck}
      busy={busy}
      error={error}
      onConfirm={handleAsk}
      onClose={onClose}
    >
      <View className="gap-4 px-1" pointerEvents={busy ? 'none' : 'auto'}>
        <SegmentedTabs
          options={openDays(group).map((d) => ({ value: d.date, label: dayName(d, copy) }))}
          value={day}
          onChange={setDay}
        />
        {join ? null : (
          <View className="gap-2">
            <Text className="font-body-medium text-note text-ink">{copy.time}</Text>
            <SegmentedTabs
              options={PICKUP_TIMES.map((t) => ({ value: t, label: timeWords(t) }))}
              value={time}
              onChange={setTime}
            />
          </View>
        )}
      </View>
    </ConfirmPanel>
  )
}
