import type { RecapContent } from '@/data/recap'

type RecapBrandBlocksProps = {
  brands: { name: string; units: number }[]
  /** All items of the year: the blocks in each row. */
  items: number
  copy: RecapContent
}

/** Most blocks in one row; a big year is drawn at this width. */
const MAX_BLOCKS = 12

/**
 * The brand picture (Figma 8 "07 Brand"): a row per brand, one block per item, the favourite
 * brand's blocks violet and the others light.
 */
export default function RecapBrandBlocks({ brands, items, copy }: RecapBrandBlocksProps) {
  const cells = Math.min(MAX_BLOCKS, Math.max(items, ...brands.map((b) => b.units)))
  return (
    <ul className="flex w-full flex-col gap-6">
      {brands.map((b, i) => (
        <li key={b.name} className="flex flex-col gap-2">
          <p className="flex justify-between font-recap-body text-[0.8125rem]">
            <span className="text-recap-text">{b.name}</span>
            <span className="text-recap-muted">{copy.brand.count(b.units)}</span>
          </p>
          <div
            className="grid gap-1.5"
            style={{ gridTemplateColumns: `repeat(${cells}, minmax(0, 1fr))` }}
            aria-hidden
          >
            {Array.from({ length: cells }, (_, c) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed blocks in a row.
                key={c}
                className={`aspect-square max-h-[1.5rem] rounded-[0.1875rem] ${c < b.units ? (i === 0 ? 'bg-recap-violet' : 'bg-recap-bar') : 'bg-recap-panel'}`}
              />
            ))}
          </div>
        </li>
      ))}
    </ul>
  )
}
