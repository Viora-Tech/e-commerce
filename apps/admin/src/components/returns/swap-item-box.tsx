import ProductThumb from '@/components/products/product-thumb'

type SwapItemBoxProps = { label: string; imageUrl: string | null; title: string; note: string }

/** One side of a swap: the item coming back, or the one going out. */
export default function SwapItemBox({ label, imageUrl, title, note }: SwapItemBoxProps) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-lg border border-border p-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <div className="flex items-center gap-3">
        <ProductThumb url={imageUrl} />
        <div className="flex min-w-0 flex-col">
          <p className="line-clamp-2 text-body-strong">{title}</p>
          <p className="text-caption text-muted-foreground">{note}</p>
        </div>
      </div>
    </div>
  )
}
