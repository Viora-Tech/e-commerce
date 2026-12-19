import CheckoutIcon from '@/components/checkout/checkout-icon'

type ItemPictureProps = { src: string | null | undefined }

/** An item's small square picture, or a bag when it has none. */
export default function ItemPicture({ src }: ItemPictureProps) {
  return (
    <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-ck bg-ck-soft text-ck-muted">
      {src ? (
        // biome-ignore lint/performance/noImgElement: product media is on the store's CDN.
        <img src={src} alt="" className="size-full! object-cover" />
      ) : (
        <CheckoutIcon name="bag" className="size-5" />
      )}
    </span>
  )
}
