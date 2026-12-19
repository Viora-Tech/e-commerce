import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useScanner } from '@/hooks/use-scanner'
import { useSerialBatch } from '@/hooks/use-serial-batch'
import { useShelfSave } from '@/hooks/use-shelf-save'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { shelfScans, toSend } from '@/lib/serial-scan'
import type { TrackedVariant } from '@/lib/serial-types'
import PillButton from './pill-button'
import SerialProductLine from './serial-product-line'
import SerialScanList from './serial-scan-list'
import SerialScanView from './serial-scan-view'
import TrayCard from './tray-card'

type ShelfScanProps = { item: TrackedVariant }

/** Scan stock you already have: units on the shelf without a serial get theirs. */
export default function ShelfScan({ item }: ShelfScanProps) {
  // Hooks
  const all = useCopy(serialsCopy, serialsHi)
  const shelf = useShelfSave(item.variantId)
  const batch = useSerialBatch(shelfScans(item.variantId), { own: [item.sku] })
  const scanner = useScanner(batch.scan, { every: true, serials: true })

  // Event handlers
  const handleSave = () => {
    batch.hush()
    shelf.save()
  }

  // Render logic
  const { shelf: copy, scan, list } = all
  const { note } = shelf
  const n = toSend(batch.scans).length
  const refused = batch.scans.length > n
  const said = !note
    ? null
    : note.kind === 'saved'
      ? note.n === 1
        ? copy.savedOne
        : fill(copy.saved, { n: count(note.n) })
      : note.kind === 'failed'
        ? copy.failed
        : note.kind === 'queued'
          ? all.queued
          : (note.message ?? all.noAnswer)
  const bad = note?.kind === 'failed' || note?.kind === 'refused'
  const label =
    n === 0 ? copy.buttonNone : n === 1 ? copy.buttonOne : fill(copy.button, { n: count(n) })

  return (
    <SerialScanView
      scanner={scanner}
      eyebrow={copy.eyebrow}
      title={copy.title}
      hint={n === 0 ? scan.hint : fill(copy.hint, { n: count(n), total: count(item.missing) })}
      entryLabel={scan.add}
      onSerial={batch.type}
    >
      <TrayCard edge={scan.edge} gapClass="gap-3.5">
        <SerialProductLine
          title={item.title}
          variant={item.variantTitle}
          sub={item.sku}
          imageUrl={item.imageUrl}
          chip={
            n >= item.missing
              ? { tone: 'ok', label: scan.allScanned }
              : {
                  tone: 'warn',
                  label: fill(list.missingCount, { n: count(item.missing - n) }),
                }
          }
        />
        {said ? (
          <View
            accessibilityRole={bad ? 'alert' : undefined}
            accessibilityLiveRegion="polite"
            className={`rounded-tile px-3.5 py-2.5 ${bad ? 'bg-bad-soft' : 'bg-ok-soft'}`}
          >
            <Text className={`font-body-medium text-note ${bad ? 'text-bad-ink' : 'text-ok-ink'}`}>
              {said}
            </Text>
          </View>
        ) : null}
        <SerialScanList batch={batch} disabled={shelf.busy} />
        {refused || n > item.missing ? (
          <Text className="font-body text-note text-warn-ink">
            {refused ? copy.refused : fill(copy.over, { n: count(item.missing) })}
          </Text>
        ) : null}
        <PillButton
          label={label}
          arrow
          haptic
          busy={shelf.busy}
          disabled={n === 0}
          onPress={handleSave}
        />
        <Text className="text-center font-body text-small text-muted">{copy.note}</Text>
      </TrayCard>
    </SerialScanView>
  )
}
