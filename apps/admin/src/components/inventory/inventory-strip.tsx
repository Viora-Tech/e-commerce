'use client'

import { ChevronsUpDown } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { FieldLabel } from '@commerce/ui/shadcn/field'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import StatusChip from '@/components/layout/status-chip'
import { inventoryContent, type ManualReasonValue } from '@/data/inventory'
import { useCopy } from '@/hooks/use-copy'
import LocationSelect, { type StoreLocation } from './location-select'
import ReasonSelect from './reason-select'

type InventoryStripProps = {
  locations: StoreLocation[]
  locationId: string
  onLocationChange: (locationId: string) => void
  /** Hidden for members who can only read stock. */
  reason: ManualReasonValue | null
  onReasonChange: (reason: ManualReasonValue) => void
  /** One row per SKU, or one per product with its SKUs folded under it. */
  byProduct: boolean
  onByProductChange: (byProduct: boolean) => void
  /** Products view with something to fold: whether every product is open. Null hides the button. */
  allExpanded: boolean | null
  onExpandAll: (open: boolean) => void
}

/** Location picker and the reason inline edits are logged with. */
export default function InventoryStrip({
  locations,
  locationId,
  onLocationChange,
  reason,
  onReasonChange,
  byProduct,
  onByProductChange,
  allExpanded,
  onExpandAll,
}: InventoryStripProps) {
  // Hooks
  const copy = useCopy(inventoryContent)

  // Event handlers
  const handleGroupChange = (next: string[]) => {
    if (next[0]) onByProductChange(next[0] === 'products')
  }

  // Render logic
  const online = locations.find((l) => l.id === locationId)?.fulfilsOnlineOrders ?? false

  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex max-w-full min-w-0 flex-col gap-1.5">
        <FieldLabel htmlFor="inventory-location">{copy.location}</FieldLabel>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <LocationSelect
            id="inventory-location"
            locations={locations}
            value={locationId}
            onChange={onLocationChange}
            className="w-75 max-w-full bg-card"
          />
          {online ? <StatusChip tone="info">{copy.defaultBadge}</StatusChip> : null}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1.5">
          <span
            id="inventory-group-label"
            className="text-period leading-4 font-medium text-ink-strong"
          >
            {copy.group.label}
          </span>
          <ToggleGroup
            variant="segmented"
            aria-labelledby="inventory-group-label"
            value={[byProduct ? 'products' : 'skus']}
            onValueChange={handleGroupChange}
          >
            <ToggleGroupItem value="skus">{copy.group.skus}</ToggleGroupItem>
            <ToggleGroupItem value="products">{copy.group.products}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        {allExpanded !== null ? (
          <Button variant="outline" className="bg-card" onClick={() => onExpandAll(!allExpanded)}>
            <ChevronsUpDown strokeWidth={1.6} aria-hidden />
            {allExpanded ? copy.tree.collapseAll : copy.tree.expandAll}
          </Button>
        ) : null}
        {reason ? (
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="inventory-reason">{copy.reason}</FieldLabel>
            <ReasonSelect
              id="inventory-reason"
              value={reason}
              onChange={onReasonChange}
              className="w-50 bg-card"
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
