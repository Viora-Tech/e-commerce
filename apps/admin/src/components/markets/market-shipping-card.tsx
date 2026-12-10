'use client'

import type { MarketShippingCoverage } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { Plus, TriangleAlert, Truck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import AppStoreLink from '@/components/apps/app-store-link'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { marketsContent } from '@/data/markets'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { INTL_LOCALE } from '@/lib/i18n'
import { routes } from '@/lib/routes'

type MarketShippingCardProps = {
  /** The market's name, for the new zone's name. */
  name: string
  /** Null when the member cannot read shipping coverage: the card is left out. */
  coverage: MarketShippingCoverage | null
}

/** Countries named before "and N more". */
const SHOWN = 4

/**
 * Whether checkout can charge shipping to this market's countries: "Ships to N countries with
 * <zones>", and a warning for the countries no zone with a rate covers, with the two ways to fix
 * it (connect a courier app that ships abroad; add a shipping rate for those countries).
 */
export default function MarketShippingCard({ name, coverage }: MarketShippingCardProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const locale = useLocale()
  const { hasPermission } = usePermissions()

  // Early returns
  if (!coverage) return null

  // Render logic
  const s = copy.shipping
  const { covered, uncovered, zoneNames, courier } = coverage
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const regions = new Intl.DisplayNames([INTL_LOCALE[locale]], { type: 'region' })
  const names = uncovered.map((c) => regions.of(c) ?? c)
  const shown = names.slice(0, SHOWN).join(', ')
  const missing = names.length > SHOWN ? copy.moreCountries(shown, names.length - SHOWN) : shown
  const warning =
    uncovered.length === 1 ? s.uncoveredOne : s.uncovered(s.countries(uncovered.length))

  return (
    <DataCard title={s.title} bodyClassName="flex flex-col gap-3">
      {covered.length > 0 ? (
        <p className="flex items-center gap-2 text-body text-ink-strong">
          <Truck aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {s.covered(s.countries(covered.length), zoneNames.join(', '))}
        </p>
      ) : null}
      {uncovered.length > 0 ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3">
          <div className="flex items-start gap-2">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-body font-medium text-ink-strong">{warning}</span>
              <span className="text-caption text-muted-foreground">{missing}</span>
              <span className="text-caption text-muted-foreground">
                {courier ? s.courierReady(courier.label) : s.noCourier}
              </span>
            </div>
          </div>
          {canManage ? (
            <div className="flex flex-wrap gap-2 pl-6">
              {courier ? null : (
                <AppStoreLink category="shipping" size="sm">
                  {s.connect}
                </AppStoreLink>
              )}
              <Button
                size="sm"
                variant={courier ? 'default' : 'outline'}
                nativeButton={false}
                render={<Link href={routes.settings.newShippingZoneFor(name, uncovered)} />}
              >
                <Plus aria-hidden="true" />
                {s.addRate}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </DataCard>
  )
}
