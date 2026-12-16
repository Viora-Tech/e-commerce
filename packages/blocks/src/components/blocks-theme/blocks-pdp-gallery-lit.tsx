'use client'

import { LIT_GALLERY } from '../blocks-kit/product-page-styles'
import ProductGallery from '../product-gallery'
import { useProductScope } from './blocks-product-scope'

type BlocksPdpGalleryLitProps = {
  stacked: boolean
  /** A magnifying circle follows the pointer over the picture. */
  lens: boolean
}

/** The gallery's lit look: one picture at a time on a stage with a light of the accent. */
export default function BlocksPdpGalleryLit({ stacked, lens }: BlocksPdpGalleryLitProps) {
  // Hooks
  const { product, images, slide, setSlide } = useProductScope()

  return (
    <div className={LIT_GALLERY} data-slot="product-gallery">
      <ProductGallery
        images={images}
        title={product?.title ?? ''}
        slide={slide}
        onSelect={setSlide}
        layout={stacked ? 'stacked' : 'rail'}
        lensZoom={lens}
      />
    </div>
  )
}
