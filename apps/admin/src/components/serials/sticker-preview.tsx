'use client'

import {
  barsPath,
  STICKER_FACE,
  type StickerPaper,
  type StickerSize,
  stickerBars,
  stickerName,
  stickerNumberSize,
  stickerPages,
  stickerRows,
} from '@commerce/invoices/stickers'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { serialStickersContent } from '@/data/serial-stickers'
import { useCopy } from '@/hooks/use-copy'

type StickerPreviewProps = {
  product: { title: string; variantTitle: string | null }
  /** The first and last number; null while they are worked out. */
  numbers: { first: string; last: string } | null
  count: number
  size: StickerSize
  paper: StickerPaper
}

/** The first sticker as it prints, drawn from the same measures as the PDF, and what comes out. */
export default function StickerPreview({
  product,
  numbers,
  count,
  size,
  paper,
}: StickerPreviewProps) {
  // Hooks
  const copy = useCopy(serialStickersContent)

  // Render logic
  const face = STICKER_FACE[size]
  const rows = stickerRows(size)
  const name = stickerName(product.title, product.variantTitle, size)
  const bars = numbers ? (stickerBars(numbers.first, size)?.bars ?? []) : []

  return (
    <div className="flex w-full shrink-0 flex-col gap-3 rounded-xl border border-border bg-muted p-4 sm:w-84">
      <p className="text-caption font-medium text-muted-foreground">{copy.preview}</p>
      {numbers ? (
        <>
          <svg
            viewBox={`0 0 ${face.width} ${face.height}`}
            role="img"
            aria-label={`${name}, ${numbers.first}`}
            className="w-full rounded-md"
          >
            {/* Paper and ink, whatever the admin's theme is. */}
            <rect width={face.width} height={face.height} fill="#ffffff" />
            <path d={barsPath(bars, 0, rows.bars, face.bars)} fill="#000000" />
            <g fill="#000000" textAnchor="middle" dominantBaseline="central">
              <text
                x={face.width / 2}
                y={rows.name + face.name.line / 2}
                fontSize={face.name.size}
                fontWeight={600}
              >
                {name}
              </text>
              <text
                x={face.width / 2}
                y={rows.number + face.number.line / 2}
                fontSize={stickerNumberSize(numbers.first, size)}
                fontWeight={500}
                className="font-mono"
              >
                {numbers.first}
              </text>
            </g>
          </svg>
          <p className="text-body font-medium wrap-anywhere tabular-nums">
            {copy.range(numbers.first, numbers.last)}
          </p>
        </>
      ) : (
        <Skeleton className="aspect-[2/1] w-full" />
      )}
      <p className="text-caption text-muted-foreground tabular-nums">
        {copy.pages(count, stickerPages(count, size, paper))}
      </p>
    </div>
  )
}
