import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { segmentsQuery } from '@spa/lib/customers-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import SegmentTemplates from '@/components/customers/segment-templates'
import SegmentsList from '@/components/customers/segments-list'
import Link from '@/components/layout/link'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import { segmentsContent } from '@/data/customers'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/** Customers › Segments: the Next page's layout (saved segments, then templates), unchanged. */
export default function SegmentsListPage() {
  // Hooks
  const copy = useCopy(segmentsContent)
  const { data: segments } = useSuspenseQuery(segmentsQuery())

  // Render logic
  return (
    <ProoflyListPage
      title={copy.title}
      summary={copy.summary(segments.length)}
      back={{ label: copy.back, href: routes.customers.list() }}
      actions={
        <Button render={<Link href={routes.customers.newSegment()} />} nativeButton={false}>
          <Plus />
          {copy.create}
        </Button>
      }
    >
      <SegmentsList segments={segments} />
      <SegmentTemplates savedNames={segments.map((s) => s.name)} />
    </ProoflyListPage>
  )
}
