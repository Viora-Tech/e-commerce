import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { aftercareGstContent } from '@/data/aftercare'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { type AftercareDetail, platformName } from './aftercare-types'

type AftercareGstCardProps = { more: AftercareDetail }

/** GST facts for the owner and their accountant. Nothing here makes or changes a GST document. */
export default function AftercareGstCard({ more }: AftercareGstCardProps) {
  // Hooks
  const copy = useCopy(aftercareGstContent)
  const fmt = useFormat()

  // Render logic
  const old = more.gst?.old
  const until = old ? fmt.date(old.creditNoteUntil) : ''
  const warranty = more.kind === 'warranty'

  return (
    <DataCard title={copy.title} bodyClassName="flex flex-col gap-2">
      {warranty ? null : <p className="text-body">{copy.swap}</p>}
      {warranty ? (
        <KeyValueList
          rows={[
            { label: copy.sameFree, value: copy.sameFreeHint },
            {
              label: copy.oldInvoice,
              hidden: !old,
              value: old?.invoice
                ? (old.invoice.number ?? copy.issued)
                : old?.importedFrom
                  ? copy.billedBy(platformName(old.importedFrom))
                  : copy.noInvoice,
            },
            {
              label: copy.creditNote,
              hidden: !old?.creditNote,
              value: old?.creditNote?.number ?? copy.issued,
            },
            {
              label: copy.lastDate,
              hidden: !old,
              value: old?.creditNotePassed ? copy.passed(until) : until,
              tone: old?.creditNotePassed ? 'danger' : 'default',
            },
          ]}
        />
      ) : null}
      <p className="text-caption text-muted-foreground">
        {!warranty || !old ? copy.ask : old.creditNotePassed ? copy.passedHint : copy.inTime}
      </p>
      {warranty && old && !old.creditNotePassed ? (
        <p className="text-caption text-muted-foreground">{copy.lastDateHint}</p>
      ) : null}
    </DataCard>
  )
}
