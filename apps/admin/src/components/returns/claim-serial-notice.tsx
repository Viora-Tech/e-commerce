'use client'

import { permissions } from '@commerce/core/permissions'
import { CircleCheckIcon, InfoIcon, TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { claimSerialContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'

type ClaimSerialNoticeProps = {
  returnId: string
  /** The serial on the request; a new one is checked again. */
  serial: string | null
}

const TONE = {
  match: 'success',
  other_order: 'warning',
  not_ours: 'warning',
  none_recorded: 'neutral',
  no_serial: 'neutral',
} as const
const ICON = { success: CircleCheckIcon, warning: TriangleAlert, neutral: InfoIcon } as const

/**
 * Is this the unit we sent? Read from the serials scanned when the order was packed. It only
 * informs: nothing on the page is hidden or blocked by it, a product that does not track serials
 * shows nothing, and a failed read says nothing.
 */
export default function ClaimSerialNotice({ returnId, serial }: ClaimSerialNoticeProps) {
  // Hooks
  const copy = useCopy(claimSerialContent)
  const { hasPermission } = usePermissions()
  const { data } = useLoad(() => api.serials.checkClaim({ returnId }), [returnId, serial])

  // Early returns
  if (!data || data.result === 'not_tracked') return null

  // Render logic
  const { unit, sent } = data
  // Nothing typed and nothing scanned at packing: there is nothing to compare.
  const result = data.result === 'no_serial' && sent.length === 0 ? 'none_recorded' : data.result
  const tone = TONE[result]
  const Icon = ICON[tone]
  const typed = data.serial
  const number = unit?.order?.number
  const said = !typed
    ? null
    : result === 'match'
      ? number && copy.match(typed, number)
      : result === 'other_order'
        ? number
          ? copy.otherOrder(typed, number)
          : copy.otherInStock(typed)
        : result === 'not_ours'
          ? copy.notOurs(typed)
          : copy.noneRecorded(typed)
  const lines = [
    said,
    result !== 'match' && sent.length > 0 ? copy.sent(sent.join(', ')) : null,
    tone === 'warning' ? copy.inform : null,
  ].filter((l): l is string => Boolean(l))

  return (
    <Alert
      tone={tone}
      role="status"
      action={
        unit && hasPermission(permissions.INVENTORY_READ) ? (
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.stock.serialNumber(unit.id)} />}
          >
            {copy.open}
          </Button>
        ) : undefined
      }
    >
      <Icon aria-hidden="true" />
      <AlertTitle>
        {result === 'other_order' && !number ? copy.noOrder : copy.title[result]}
      </AlertTitle>
      {lines.length > 0 ? (
        <AlertDescription className="wrap-anywhere">{lines.join(' ')}</AlertDescription>
      ) : null}
    </Alert>
  )
}
