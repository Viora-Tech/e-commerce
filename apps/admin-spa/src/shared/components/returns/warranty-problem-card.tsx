import { returnReasonLabel } from '@commerce/core/returns'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { returnDetailContent, returnsContent } from '@/data/returns'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import ClaimMediaGallery from './claim-media-gallery'
import type { ReturnDetail } from './return-types'

type WarrantyProblemCardProps = { detail: ReturnDetail }

/** Links the customer pasted for files too big to upload, once claims carry them. */
const linksOf = (r: ReturnDetail): string[] => {
  const raw: unknown = (r as { links?: unknown }).links
  return Array.isArray(raw) ? raw.filter((u): u is string => typeof u === 'string') : []
}

/** What the customer says is wrong, with their photos and video. */
export default function WarrantyProblemCard({ detail: r }: WarrantyProblemCardProps) {
  // Hooks
  const { problem: copy } = useCopy(warrantyDetailContent)
  const { reasons } = useCopy(returnsContent)
  const { noNote, decision } = useCopy(returnDetailContent)

  // Render logic
  const links = linksOf(r)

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
            hidden: r.photos.length === 0 && !r.videoUrl && links.length === 0,
            value: (
              <ClaimMediaGallery
                photos={r.photos}
                videos={r.videoUrl ? [r.videoUrl] : []}
                links={links}
              />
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
