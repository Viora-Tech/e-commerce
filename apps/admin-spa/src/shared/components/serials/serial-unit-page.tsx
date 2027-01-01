'use client'

import { permissions } from '@commerce/core/permissions'
import { Pencil, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import ActionMenu from '@/components/layout/action-menu'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import ProductThumb from '@/components/products/product-thumb'
import StatusLabel from '@/components/status/status-label'
import { serialUnitContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import type { api } from '@/lib/api-client'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import CorrectSerialDialog from './correct-serial-dialog'
import RemoveSerialsDialog from './remove-serials-dialog'
import { unitName } from './serial-columns'
import SerialLifeCard from './serial-life-card'
import SerialUnitCards from './serial-unit-cards'
import SerialUnitSide from './serial-unit-side'

/** One unit as its page reads it (`serials.get`). */
export type SerialUnit = Awaited<ReturnType<typeof api.serials.get>>

type SerialUnitPageProps = {
  unit: SerialUnit
  /** The shop takes warranty claims, so a replacement can be started. */
  claims: boolean
}

type Doing = 'correct' | 'remove' | null

/** One unit: what it is, who has it, where it came from, its warranty and everything that happened. */
export default function SerialUnitPage({ unit, claims }: SerialUnitPageProps) {
  // Hooks
  const copy = useCopy(serialUnitContent)
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [doing, setDoing] = useState<Doing>(null)

  // Event handlers
  const handleChanged = () => router.refresh()

  // Render logic
  const canWrite = hasPermission(permissions.INVENTORY_WRITE)
  const canClaim = claims && unit.status === 'sold' && hasPermission(permissions.ORDERS_WRITE)
  const { order, product } = unit
  // Only a unit on the shelf or back from a customer can be removed; the server refuses the rest.
  const removable = unit.status === 'in_stock' || unit.status === 'returned'

  return (
    <ProoflyDetailPage
      header={
        <PageHeader
          title={unit.serial}
          back={{ label: copy.back, href: routes.stock.serialNumbers() }}
          lead={{
            kind: 'tile',
            node: <ProductThumb url={product.imageUrl} className="size-full" />,
          }}
          subtitle={unitName(product)}
          badges={<StatusLabel kind="serial" value={unit.status} variant="soft" />}
          actions={
            <>
              {canWrite ? (
                <ActionMenu
                  label={copy.moreActions}
                  variant="outline"
                  size="md"
                  items={[
                    { label: copy.correct, icon: Pencil, onSelect: () => setDoing('correct') },
                    {
                      label: copy.remove,
                      icon: Trash2,
                      destructive: true,
                      hidden: !removable,
                      onSelect: () => setDoing('remove'),
                    },
                  ]}
                />
              ) : null}
              {order && hasPermission(permissions.ORDERS_READ) ? (
                <Button
                  variant="outline"
                  nativeButton={false}
                  render={<Link href={routes.orders.detail(order.id)} />}
                >
                  {copy.openOrder}
                </Button>
              ) : null}
              {order && canClaim ? (
                <Button
                  nativeButton={false}
                  render={
                    <Link
                      href={routes.orders.newWarrantyClaim({
                        orderId: order.id,
                        variantId: product.variantId,
                        serial: unit.serial,
                      })}
                    />
                  }
                >
                  {copy.startClaim}
                </Button>
              ) : null}
            </>
          }
        />
      }
      main={
        <>
          <SerialUnitCards unit={unit} />
          <SerialLifeCard life={unit.life} />
        </>
      }
      side={<SerialUnitSide unit={unit} />}
    >
      {doing === 'correct' ? (
        <CorrectSerialDialog
          id={unit.id}
          serial={unit.serial}
          onClose={() => setDoing(null)}
          onSaved={handleChanged}
        />
      ) : null}
      <RemoveSerialsDialog
        ids={[unit.id]}
        open={doing === 'remove'}
        onOpenChange={(open) => !open && setDoing(null)}
        onRemoved={handleChanged}
      />
    </ProoflyDetailPage>
  )
}
