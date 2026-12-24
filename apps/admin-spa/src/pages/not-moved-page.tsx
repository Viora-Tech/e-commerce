import { Button } from '@commerce/ui/shadcn/button'
import { spaContent } from '@spa/data/spa'
import { useLocation } from '@tanstack/react-router'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'
import { useCopy } from '@/hooks/use-copy'

/** Where today's admin runs; the same page opens there. */
const NEXT_ADMIN = import.meta.env.VITE_NEXT_ADMIN_URL ?? 'http://localhost:3200'

/** An admin page that is not in the SPA yet: say so, and open it in the Next admin. */
export default function NotMovedPage() {
  // Hooks
  const copy = useCopy(spaContent)
  const href = useLocation({ select: (l) => l.href })

  // Render logic
  const words = copy.notMoved
  return (
    <PageBody>
      <PageState
        kind="not-found"
        heading={words.heading}
        body={words.body}
        action={
          <Button render={<a href={`${NEXT_ADMIN}${href}`} />} nativeButton={false}>
            {words.open}
          </Button>
        }
      />
    </PageBody>
  )
}
