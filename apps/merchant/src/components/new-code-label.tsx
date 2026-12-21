import { Text } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { serialsHi } from '@/data/hi/serials'
import { newCodeCopy } from '@/data/new-code'
import { serialsCopy } from '@/data/serials'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { fill, useCopy } from '@/lib/copy'
import type { NewCode } from '@/lib/new-code'
import NewCodeHead from './new-code-head'
import NoteBox from './note-box'
import SerialEntry from './serial-entry'
import TrayCard from './tray-card'

type NewCodeLabelProps = { flow: NewCodeFlow; now: NewCode }

/** A shop barcode cannot be a serial, so the serial's own label is scanned or typed. */
export default function NewCodeLabel({ flow, now }: NewCodeLabelProps) {
  // Hooks
  const { label: copy } = useCopy(newCodeCopy, newCodeHi)
  const { scan } = useCopy(serialsCopy, serialsHi)

  return (
    <>
      <NewCodeHead title={copy.title} sub={fill(copy.sub, { code: now.code })} onBack={flow.back} />
      <TrayCard gapClass="gap-3.5">
        <Text className="font-body text-body text-muted">{copy.body}</Text>
        {flow.problem ? <NoteBox tone="bad">{flow.problem}</NoteBox> : null}
        <SerialEntry label={scan.find} busy={flow.busy} onSerial={flow.readLabel} />
      </TrayCard>
    </>
  )
}
