import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { useCopy } from '@/lib/copy'
import type { NewCode } from '@/lib/new-code'
import NewCodeAdded from './new-code-added'
import NewCodeKind from './new-code-kind'
import NewCodeLabel from './new-code-label'
import NewCodeMake from './new-code-make'
import NewCodeProduct from './new-code-product'
import NewCodeReplace from './new-code-replace'
import NewCodeRound from './new-code-round'
import NewCodeSaved from './new-code-saved'
import NewCodeStock from './new-code-stock'
import NewCodeTaken from './new-code-taken'
import NewCodeTurnOn from './new-code-turn-on'
import PillButton from './pill-button'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type NewCodeStepsProps = {
  flow: NewCodeFlow
  now: NewCode
  locationId: string | null
  /** The camera cannot be used, so serials are typed. */
  typing: boolean
  /** The same label may be read again. */
  onAgain: () => void
  /** On to the next code; nothing of this one is saved. */
  onNext: () => void
  onFinish: () => void
}

/** The open step of "Scan a new code" (Figma 1410:3860), on the scanner's sheet or on a page. */
export default function NewCodeSteps({
  flow,
  now,
  locationId,
  typing,
  onAgain,
  onNext,
  onFinish,
}: NewCodeStepsProps) {
  // Hooks
  const { sent } = useCopy(newCodeCopy, newCodeHi)

  // Render logic
  const { step, item } = now
  const { taken } = flow

  return (
    <StaggerItem key={step} index={0}>
      <View className="gap-3.5">
        {step === 'kind' ? <NewCodeKind flow={flow} now={now} onAgain={onAgain} /> : null}
        {step === 'label' ? <NewCodeLabel flow={flow} now={now} /> : null}
        {step === 'product' ? (
          <NewCodeProduct flow={flow} now={now} locationId={locationId} />
        ) : null}
        {step === 'make' ? <NewCodeMake flow={flow} now={now} /> : null}
        {step === 'replace' && item ? (
          <NewCodeReplace flow={flow} now={now} item={item} onKeep={onNext} />
        ) : null}
        {step === 'turnOn' && item ? <NewCodeTurnOn flow={flow} item={item} /> : null}
        {step === 'stock' && item ? <NewCodeStock flow={flow} now={now} item={item} /> : null}
        {step === 'saved' && item ? (
          <NewCodeSaved flow={flow} item={item} onFinish={onFinish} />
        ) : null}
        {step === 'round' && item ? (
          <NewCodeRound flow={flow} now={now} item={item} typing={typing} />
        ) : null}
        {step === 'taken' && taken ? <NewCodeTaken flow={flow} unit={taken.unit} /> : null}
        {step === 'added' && item ? (
          <NewCodeAdded flow={flow} item={item} onFinish={onFinish} />
        ) : null}
        {step === 'sent' ? (
          <>
            <TrayCard edge={sent.edge}>
              <Text accessibilityLiveRegion="polite" className="font-body text-body text-muted">
                {sent.body}
              </Text>
            </TrayCard>
            <PillButton label={sent.next} tone="light" onPress={onNext} />
          </>
        ) : null}
      </View>
    </StaggerItem>
  )
}
