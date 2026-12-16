import { blocksKitContent as copy } from '../../data/blocks-kit'
import { safeHref } from '../../slot-types'
import BlocksIcon from '../blocks-theme/blocks-icon'

export type KitStockCountProps = {
  id?: string | undefined
  /** The collection counted (its handle); blank counts nothing. */
  collection: string
  /** The line; `{count}` becomes the number of products in stock. */
  text: string
  /** An icon before the line (a key of the Blocks icon set), blank for none. */
  icon: string
  /** The icon on a small square tile, in the accent colour. */
  tile?: boolean | undefined
  /** What is counted: products in stock now, or every product of the collection. */
  counts?: 'stock' | 'all' | undefined
  /** The line opens the collection (filtered to what is in stock when counting stock). */
  link: boolean
  /** Bold words in the text colour; off: plain words in the muted colour. */
  strong?: boolean | undefined
  /** The number, filled by the loader (`resolveData`), never typed. */
  total?: number | undefined
  editing?: boolean | undefined
}

/**
 * How many products of a collection are in stock right now ("85 products in stock"), or how many
 * it has ("34 products"), read when the page is drawn. The live page hides it (icon and all) when nothing is in stock or no
 * collection is set; the editor shows a sample instead.
 */
export default function KitStockCount({
  id,
  collection,
  text,
  icon,
  tile,
  counts,
  link,
  strong = true,
  total,
  editing,
}: KitStockCountProps) {
  // Early returns
  const count = typeof total === 'number' && total > 0 ? total : 0
  if (count === 0 && !editing) return null

  // Render logic
  const line = String(text || copy.stock.text).replaceAll(
    '{count}',
    String(count || copy.stock.sample),
  )
  const href =
    link && collection
      ? safeHref(
          `/collections/${encodeURIComponent(collection)}${counts === 'all' ? '' : '?filter.v.availability=1'}`,
        )
      : null
  const words = strong ? 'font-semibold text-(--foreground)' : 'text-(--muted-foreground)'

  return (
    <p
      data-block-id={id}
      className="m-0 inline-flex items-center gap-2 text-sm whitespace-nowrap has-data-[slot=icon-tile]:gap-3"
    >
      {icon && tile ? <BlocksIcon icon={icon} size="small" accent tile /> : null}
      {icon && !tile ? (
        <span className="contents [&_svg]:size-[1.125rem] [&_svg]:text-(--primary)">
          <BlocksIcon icon={icon} size="small" />
        </span>
      ) : null}
      {href ? (
        <a href={href} className={`${words} no-underline hover:underline`}>
          {line}
        </a>
      ) : (
        <span className={words}>{line}</span>
      )}
    </p>
  )
}
