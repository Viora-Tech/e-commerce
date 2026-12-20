import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'
import { contractPageContent } from '@/data/contracts'
import { getCopy } from '@/lib/copy-server'
import { routes } from '@/lib/routes'

export default async function NotFound() {
  const { notFound: copy } = await getCopy(contractPageContent)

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
