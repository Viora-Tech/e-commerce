import { asSlot } from '../../slot-types'
import BlocksHeroBackdrop, {
  type BlocksHeroBackdropProps,
  hasHeroMedia,
} from './blocks-hero-backdrop'
import { toneVars } from './blocks-section-tone'

export type SlideHeight = 'small' | 'medium' | 'large'

type BlocksSlideProps = {
  id?: string | undefined
  content: unknown
  image?: BlocksHeroBackdropProps['image']
  overlay?: number | undefined
  height?: SlideHeight | undefined
}

const HEIGHT: Record<SlideHeight, string> = {
  small: 'min-h-[20rem]',
  medium: 'min-h-[28rem]',
  large: 'min-h-[36rem]',
}

/**
 * One slide of a Slideshow: its picture behind a dark overlay (white words over it) or the theme's
 * muted surface without one, and its blocks centred on top.
 */
export default function BlocksSlide({
  id,
  content,
  image,
  overlay,
  height = 'medium',
}: BlocksSlideProps) {
  // Render logic
  const Content = asSlot(content)
  const media = hasHeroMedia({ image })

  return (
    <div
      data-block-id={id}
      data-slot="slide"
      className={`relative isolate flex w-full flex-col justify-center overflow-hidden rounded-(--radius) px-6 py-12 md:px-16 ${media ? '' : 'bg-(--muted)'} ${HEIGHT[height] ?? HEIGHT.medium}`}
      style={toneVars(media ? 'media' : undefined)}
    >
      <BlocksHeroBackdrop image={image} overlay={overlay} />
      <Content
        className="relative flex w-full flex-col items-center gap-4 text-center"
        minEmptyHeight={64}
      />
    </div>
  )
}
