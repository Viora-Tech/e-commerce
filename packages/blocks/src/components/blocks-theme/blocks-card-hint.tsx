import { CARD_HINT } from './blocks-card-styles'

type BlocksCardHintProps = { text: string }

/** An editor-only line where a card block has nothing to draw (outside a card, no product). */
export default function BlocksCardHint({ text }: BlocksCardHintProps) {
  // Render logic
  return <p className={CARD_HINT}>{text}</p>
}
