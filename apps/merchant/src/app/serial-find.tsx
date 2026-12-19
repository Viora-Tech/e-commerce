import { SearchX } from 'lucide-react-native'
import { Text } from 'react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import SerialAccess from '@/components/serial-access'
import SerialScanView from '@/components/serial-scan-view'
import SerialUnitList from '@/components/serial-unit-list'
import SkeletonRows from '@/components/skeleton-rows'
import TrayCard from '@/components/tray-card'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCan } from '@/hooks/use-member'
import { useScanner } from '@/hooks/use-scanner'
import { useSerialFind } from '@/hooks/use-serial-find'
import { fill, useCopy } from '@/lib/copy'

/** Look up a unit: one match opens it, two products with the same number let the member choose. */
export default function SerialFindScreen() {
  // Hooks
  const all = useCopy(serialsCopy, serialsHi)
  const can = useCan()
  const flow = useSerialFind()
  const scanner = useScanner(
    (code) => {
      if (code) flow.find(code)
      else flow.refuse(all.scan.said.notSerial)
    },
    { serials: true },
  )

  // Event handlers
  const handleNext = () => {
    flow.clear()
    scanner.next()
  }
  const handleRetry = () => {
    if (flow.answer?.serial) flow.find(flow.answer.serial)
    else handleNext()
  }

  // Render logic
  const { find: copy, scan } = all
  const { busy, answer } = flow

  // Early returns
  if (!can('inventory.read')) {
    return (
      <Screen withTabBar={false} header={<PageHeader back title={copy.title} />}>
        <SerialAccess />
      </Screen>
    )
  }

  return (
    <SerialScanView
      scanner={scanner}
      eyebrow={copy.eyebrow}
      title={copy.title}
      hint={copy.hint}
      entryLabel={scan.find}
      busy={busy}
      onSerial={flow.find}
    >
      {busy ? (
        <SkeletonRows rows={1} />
      ) : !answer ? (
        <TrayCard edge={copy.edge}>
          <Text className="pt-1 font-body text-body text-muted">{copy.help}</Text>
        </TrayCard>
      ) : answer.units === null ? (
        <ErrorCard message={answer.message} onRetry={handleRetry} />
      ) : answer.units.length > 0 ? (
        <SerialUnitList units={answer.units} edge={copy.several} />
      ) : (
        <EmptyCard
          icon={SearchX}
          title={fill(copy.none, { serial: answer.serial })}
          body={copy.noneBody}
        />
      )}
      {answer ? <PillButton label={copy.another} tone="strong" onPress={handleNext} /> : null}
    </SerialScanView>
  )
}
