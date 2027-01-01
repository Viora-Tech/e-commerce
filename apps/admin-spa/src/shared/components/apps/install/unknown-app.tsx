'use client'

import { Puzzle } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import { appsPagesContent } from '@/data/apps-pages'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/** `/apps/install?app=<id>` for an id this deployment does not ship: say so, back to the store. */
export default function UnknownApp() {
  // Hooks
  const copy = useCopy(appsPagesContent)

  // Render logic
  return (
    <PageBody width="narrow">
      <EmptyState
        variant="page"
        icon={Puzzle}
        heading={copy.install.unknown.heading}
        body={copy.install.unknown.body}
        action={
          <Button nativeButton={false} render={<Link href={routes.apps.store()} />}>
            {copy.install.unknown.action}
          </Button>
        }
      />
    </PageBody>
  )
}
