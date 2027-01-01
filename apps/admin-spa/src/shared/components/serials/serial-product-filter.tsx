'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { serialsContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import type { TrackedVariant } from './tracked-product-row'

type SerialProductFilterProps = {
  products: TrackedVariant[]
  value: string | null
  onChange: (productId: string | null) => void
}

const ALL = 'all'

/** "All products": narrows the list to one product that tracks serials. */
export default function SerialProductFilter({
  products,
  value,
  onChange,
}: SerialProductFilterProps) {
  // Hooks
  const copy = useCopy(serialsContent)

  // Early returns
  if (products.length === 0) return null

  // Render logic
  const titles = new Map(products.map((p) => [p.productId, p.title]))
  const options = [...titles].sort((a, b) => a[1].localeCompare(b[1]))
  const items = { [ALL]: copy.allProducts, ...Object.fromEntries(titles) }
  // A product from an old link that no longer tracks serials still shows its units.
  const chosen = value ?? ALL

  return (
    <Select
      items={items}
      value={chosen}
      onValueChange={(v) => onChange(v === ALL || !v ? null : String(v))}
    >
      <SelectTrigger aria-label={copy.productFilter} className="w-full min-w-0 sm:w-52">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{copy.allProducts}</SelectItem>
        {options.map(([id, title]) => (
          <SelectItem key={id} value={id}>
            {title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
