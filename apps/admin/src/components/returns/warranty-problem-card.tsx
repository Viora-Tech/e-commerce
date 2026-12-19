import { returnReasonLabel } from '@commerce/core/returns'
import { Video } from '@commerce/ui/icons'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { returnDetailContent, returnsContent } from '@/data/returns'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import type { ReturnDetail } from './return-types'

type WarrantyProblemCardProps = { detail: ReturnDetail }

const TILE =
  'flex size-20 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/40'

/** What the customer says is wrong, with their photos and video. */
export default function WarrantyProblemCard({ detail: r }: WarrantyProblemCardProps) {
  // Hooks
  const { problem: copy } = useCopy(warrantyDetailContent)
  const { reasons } = useCopy(returnsContent)
  const { noNote, photoAlt, decision } = useCopy(returnDetailContent)

  // Render logic
  return (
    <DataCard title={copy.title} bodyClassName="flex flex-col gap-3">
      <KeyValueList
        rows={[
          {
            label: copy.what,
            value: r.reason ? returnReasonLabel(r.reason, reasons, copy.labels) : '',
          },
          {
            label: copy.note,
            value: <span className="whitespace-pre-line">{r.customerNote || noNote}</span>,
          },
          {
            label: copy.media,
            hidden: r.photos.length === 0 && !r.videoUrl,
            value: (
              <span className="flex flex-wrap gap-2 pt-1">
                {r.photos.map((url, i) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className={TILE}
                  >
                    {/* biome-ignore lint/performance/noImgElement: customer upload on the store's storage. */}
                    <img src={url} alt={photoAlt(i + 1)} className="size-full object-cover" />
                  </a>
                ))}
                {r.videoUrl ? (
                  <a
                    href={r.videoUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label={copy.video}
                    className={TILE}
                  >
                    <Video aria-hidden="true" className="size-6 text-muted-foreground" />
                  </a>
                ) : null}
              </span>
            ),
          },
        ]}
      />
      {r.status === 'rejected' && r.decisionNote ? (
        <p className="rounded-lg bg-danger-soft px-3 py-2 text-danger">
          {decision.declinedBecause(r.decisionNote)}
        </p>
      ) : null}
    </DataCard>
  )
}
