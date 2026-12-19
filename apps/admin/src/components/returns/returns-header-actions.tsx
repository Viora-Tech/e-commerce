import { Plus, Settings } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { aftercareListContent } from '@/data/aftercare'
import { returnsContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type ReturnsHeaderActionsProps = {
  /** Claims that wait for a brand; the button shows only when there are some. */
  waitingBrands: number
  /** The shop takes warranty claims. */
  claims: boolean
}

/** The Returns list's buttons: rules, brand claims, and (with warranty claims on) Create claim. */
export default function ReturnsHeaderActions({ waitingBrands, claims }: ReturnsHeaderActionsProps) {
  // Hooks
  const copy = useCopy(returnsContent)
  const words = useCopy(aftercareListContent)

  return (
    <>
      <Button
        variant="outline"
        render={<Link href={routes.settings.returns()} />}
        nativeButton={false}
      >
        <Settings aria-hidden="true" />
        {copy.rules}
      </Button>
      {waitingBrands > 0 ? (
        <Button
          variant="outline"
          render={<Link href={routes.orders.brandClaims()} />}
          nativeButton={false}
        >
          {words.brandClaims(waitingBrands)}
        </Button>
      ) : null}
      {claims ? (
        <Button render={<Link href={routes.orders.newWarrantyClaim()} />} nativeButton={false}>
          <Plus aria-hidden="true" />
          {words.createClaim}
        </Button>
      ) : null}
    </>
  )
}
