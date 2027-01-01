'use client'

import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'
import { contractPageContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

export default function NotFound() {
  // Hooks
  const { notFound: copy } = useCopy(contractPageContent)

  // Render logic
  return (
    <PageBody width="narrow">
      <PageState
        kind="not-found"
        heading={copy.heading}
        body={copy.body}
        action={
          <Button render={<Link href={routes.customers.companies()} />} nativeButton={false}>
            {copy.action}
          </Button>
        }
      />
    </PageBody>
  )
}
