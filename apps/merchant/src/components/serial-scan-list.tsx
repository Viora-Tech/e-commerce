import { Check, CircleAlert, X } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useNow } from '@/hooks/use-now'
import type { SerialBatch } from '@/hooks/use-serial-batch'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { clock, count } from '@/lib/format'
import { ICON_STROKE } from '@/lib/theme'
import PillButton from './pill-button'
import PressScale from './press-scale'
import StaggerItem from './stagger-item'

type SerialScanListProps = {
  batch: SerialBatch
  /** Most boxes that can be scanned here, for "All 20 are scanned". */
  limit?: number
  disabled?: boolean
  /** A second button beside "Show all", in place of "Undo last" (Figma "box after box"). */
  other?: { label: string; onPress: () => void }
}

/** Rows shown before "Show all". */
const FIRST = 3
const JUST_NOW_S = 3

/** Every box scanned so far, newest first, each one can be taken off (Figma 1376:9385). */
export default function SerialScanList({
  batch,
  limit,
  disabled = false,
  other,
}: SerialScanListProps) {
  // Hooks
  const { scan: copy, remove } = useCopy(serialsCopy, serialsHi)
  const { colors } = useTheme()
  const now = useNow(1000)
  const [open, setOpen] = useState(false)

  // Event handlers
  const ago = (at: number) => {
    const s = Math.max(0, Math.round((now.getTime() - at) / 1000))
    return s < JUST_NOW_S
      ? copy.justNow
      : s < 60
        ? fill(copy.secondsAgo, { n: s })
        : clock(new Date(at))
  }

  // Render logic
  const { scans, said } = batch
  const [newest] = scans
  const rows = open ? scans : scans.slice(0, FIRST)
  const all = open ? copy.showLess : fill(copy.showAll, { n: count(scans.length) })
  const words =
    said && said.result !== 'added'
      ? fill(copy.said[said.result], { serial: said.serial, n: count(limit ?? scans.length) })
      : null

  return (
    <View className="gap-2.5">
      {words ? (
        <View
          accessibilityRole="alert"
          className="flex-row items-center gap-2 rounded-tile bg-warn-soft px-3.5 py-2.5"
        >
          <CircleAlert size={16} color={colors['warn-ink']} strokeWidth={ICON_STROKE} />
          <Text className="min-w-0 flex-1 font-body-medium text-note text-warn-ink">{words}</Text>
        </View>
      ) : null}
      <View className="rounded-field bg-chip px-3.5 py-1.5">
        {scans.length === 0 ? (
          <Text className="py-2 font-body text-note text-muted">{copy.nothingYet}</Text>
        ) : null}
        {rows.map((s) => (
          <StaggerItem key={s.key} index={0} fresh={s.key === newest?.key}>
            <View className="min-h-11 flex-row items-center gap-2.5">
              {s.problem ? (
                <CircleAlert size={16} color={colors.bad} strokeWidth={ICON_STROKE} />
              ) : (
                <Check size={16} color={colors.ink} strokeWidth={ICON_STROKE} />
              )}
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="font-body-medium text-body text-ink">
                  {s.serial}
                </Text>
                {s.problem ? (
                  <Text className="pb-1 font-body text-small text-bad">{s.problem}</Text>
                ) : null}
              </View>
              <Text className="font-body text-small text-muted">{ago(s.at)}</Text>
              <PressScale
                accessibilityRole="button"
                accessibilityLabel={fill(remove, { serial: s.serial })}
                disabled={disabled}
                onPress={() => batch.undo(s.key)}
                className="-mr-2.5 size-11 items-center justify-center"
              >
                <X size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
              </PressScale>
            </View>
          </StaggerItem>
        ))}
      </View>
      {other ? (
        <View className="flex-row gap-2">
          {scans.length > FIRST ? (
            <View className="flex-1">
              <PillButton label={all} tone="soft" size="small" onPress={() => setOpen(!open)} />
            </View>
          ) : null}
          <View className="flex-1">
            <PillButton
              label={other.label}
              tone="soft"
              size="small"
              disabled={disabled}
              onPress={other.onPress}
            />
          </View>
        </View>
      ) : newest ? (
        <View className="flex-row gap-2">
          <PillButton
            label={copy.undo}
            tone="light"
            size="small"
            disabled={disabled}
            onPress={() => batch.undo(newest.key)}
          />
          {scans.length > FIRST ? (
            <PillButton label={all} tone="light" size="small" onPress={() => setOpen(!open)} />
          ) : null}
        </View>
      ) : null}
    </View>
  )
}
