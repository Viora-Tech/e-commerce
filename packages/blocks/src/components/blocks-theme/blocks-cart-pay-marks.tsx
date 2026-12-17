import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import { PAYMENT_MARKS } from '../../data/payment-marks'
import { PAY_MARKS } from './blocks-cart-look-styles'

type BlocksCartPayMarksProps = { labels: string[] }

/** The logos that stand for a way to pay: UPI its own, cards Visa and Mastercard on one tile. */
const marksOf = (label: string): { name: string; svg: string }[] => {
  const named = /\bcards?\b/i.test(label) ? ['Visa', 'Mastercard'] : label === 'UPI' ? ['UPI'] : []
  return named.flatMap((name) => {
    const svg = PAYMENT_MARKS.find((m) => m.match.test(name))?.svg
    return svg ? [{ name, svg }] : []
  })
}

/** The store's ways to pay as logos on white tiles; one with no logo of its own stays words. */
export default function BlocksCartPayMarks({ labels }: BlocksCartPayMarksProps) {
  // Render logic
  return (
    <ul className={PAY_MARKS.root} aria-label={copy.ui.payWith}>
      {labels.map((label) => {
        const marks = marksOf(label)
        return marks.length === 0 ? (
          <li key={label} className={PAY_MARKS.words}>
            {label}
          </li>
        ) : (
          <li key={label} className={marks.length > 1 ? PAY_MARKS.pair : PAY_MARKS.one}>
            <span className="sr-only">{label}</span>
            {marks.map(({ name, svg }) => (
              <span
                key={name}
                aria-hidden
                className={PAY_MARKS.mark}
                // Our own fixed marks (`payment-marks.ts`), never merchant input.
                // biome-ignore lint/security/noDangerouslySetInnerHtml: static logo data
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            ))}
          </li>
        )
      })}
    </ul>
  )
}
