import { blocksThemeContent } from '../../data/blocks-theme'
import { safeHref } from '../../slot-types'
import Icon from '../icon'
import Picture from '../picture'
import ProductImagePlaceholder from '../product-image-placeholder'
import { SOCIAL_POST } from './social-styles'

type Network = keyof typeof blocksThemeContent.socialNames

export type KitSocialPostProps = {
  id?: string | undefined
  network: Network
  image?: { url?: string; alt?: string } | null | undefined
  caption: string
  /** The post's own address, opened in a new tab. */
  link: string
  /** Rounder, and rises under the pointer. */
  lift?: boolean | undefined
  editing?: boolean | undefined
}

/**
 * One social post you picked: its still, caption and network, opening the post itself. Nothing is
 * read from the network. Draws nothing on the live site without a picture.
 */
export default function KitSocialPost({
  id,
  network,
  image,
  caption,
  link,
  lift,
  editing = false,
}: KitSocialPostProps) {
  // Early returns
  if (!image?.url && !editing) return null

  // Render logic
  const name = blocksThemeContent.socialNames[network] ?? ''
  const text = caption.trim()
  const href = safeHref(link)
  const box = lift ? `${SOCIAL_POST.root} ${SOCIAL_POST.lift}` : SOCIAL_POST.root
  const body = (
    <>
      {image?.url ? (
        <Picture
          image={{ url: image.url, alt: '' }}
          alt={text ? '' : (image.alt ?? '')}
          sizes="(min-width: 48rem) 17.5rem, 62vw"
          fill
        />
      ) : (
        <ProductImagePlaceholder />
      )}
      <span className={SOCIAL_POST.badge}>
        <Icon name={network} size={16} />
      </span>
      {text ? <span className={SOCIAL_POST.caption}>{text}</span> : null}
      <span className="sr-only">{name}</span>
    </>
  )

  return href ? (
    <a
      data-block-id={id}
      data-slot="social-post"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={box}
    >
      {body}
    </a>
  ) : (
    <div data-block-id={id} data-slot="social-post" className={box}>
      {body}
    </div>
  )
}
