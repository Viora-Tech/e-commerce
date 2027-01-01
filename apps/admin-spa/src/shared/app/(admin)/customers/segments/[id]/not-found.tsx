import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'
import { segmentsContent } from '@/data/customers'

export default function NotFound() {
  const { heading, body, action } = segmentsContent.notFound

  return (
    <PageBody width="narrow">
      <PageState
        kind="not-found"
        heading={heading}
        body={body}
        action={
          <Button render={<Link href={action.href} />} nativeButton={false}>
            {action.label}
          </Button>
        }
      />
    </PageBody>
  )
}
