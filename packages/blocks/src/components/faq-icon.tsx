import type { FaqIcon as Kind } from '../sections/faq-fields'
import Icon from './icon'

type FaqIconProps = {
  kind: Kind
  size?: number | undefined
}

/**
 * A question's open and close mark inside a `<details className="group/faq">`: a plus that turns
 * into a minus, or a chevron that turns over. Drawn by CSS alone, so it needs no script.
 */
export default function FaqIcon({ kind, size = 16 }: FaqIconProps) {
  // Early returns
  if (kind === 'chevron')
    return (
      <span
        aria-hidden
        className="inline-flex shrink-0 transition-transform duration-200 group-open/faq:rotate-180 motion-reduce:transition-none"
      >
        <Icon name="chevron-down" size={size} />
      </span>
    )

  return (
    <span aria-hidden className="inline-flex shrink-0">
      <span className="inline-flex group-open/faq:hidden">
        <Icon name="plus" size={size} />
      </span>
      <span className="hidden group-open/faq:inline-flex">
        <Icon name="minus" size={size} />
      </span>
    </span>
  )
}
