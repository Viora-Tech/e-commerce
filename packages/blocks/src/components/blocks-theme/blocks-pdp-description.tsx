'use client'

import { RichTextRenderer, richTextToPlainText } from '@commerce/richtext'
import { useState } from 'react'
import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import { descriptionDoc } from '../../product-data'
import BlocksCardHint from './blocks-card-hint'
import BlocksNoProductHint from './blocks-no-product-hint'
import { useProductScope } from './blocks-product-scope'
import { BK } from './blocks-theme-styles'

type BlocksPdpDescriptionProps = {
  /** Past about 280 characters the text is cut behind "Read more". */
  clamp?: boolean | undefined
  editing?: boolean | undefined
}

const CLAMP_AT = 280

/** The product's own description, in the theme's body font, cut behind Read more when long. */
export default function BlocksPdpDescription({
  clamp = false,
  editing = false,
}: BlocksPdpDescriptionProps) {
  // Hooks
  const { product } = useProductScope()
  const [open, setOpen] = useState(false)

  // Early returns
  if (!product) return editing ? <BlocksNoProductHint /> : null
  const doc = descriptionDoc(product.description)
  if (!doc) return editing ? <BlocksCardHint text={copy.hints.noDescription} /> : null

  // Render logic
  const long = clamp && richTextToPlainText(doc).length > CLAMP_AT
  const cut = long && !open

  return (
    <div className="flex flex-col gap-2">
      <div
        className={`${BK.body} text-sm leading-relaxed [&_a]:underline [&_li]:ml-5 [&_ol]:list-decimal [&_p]:m-0 [&_p+p]:mt-3 [&_ul]:list-disc ${cut ? 'line-clamp-5' : ''}`}
      >
        <RichTextRenderer data={doc} />
      </div>
      {long ? (
        <button
          type="button"
          className="w-fit border-0! bg-transparent! p-0 text-sm text-(--foreground) underline underline-offset-4"
          onClick={() => setOpen(!open)}
        >
          {open ? copy.ui.showLess : copy.ui.readMore}
        </button>
      ) : null}
    </div>
  )
}
