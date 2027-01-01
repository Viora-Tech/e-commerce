import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'
import { companyPageContent } from '@/data/companies'
import { routes } from '@/lib/routes'

export default function NotFound() {
  const { heading, body, action } = companyPageContent.notFound

  return (
    <PageBody width="narrow">
      <PageState
        kind="not-found"
        heading={heading}
        body={body}
        action={
          <Button render={<Link href={routes.customers.companies()} />} nativeButton={false}>
            {action}
          </Button>
        }
      />
    </PageBody>
  )
}
