import { RichTextRenderer, type RichTextValue } from '@commerce/richtext'
import { kitProductContent as copy } from '../../../data/kit-added/product'
import { descriptionDoc } from '../../../product-data'
import type { ProductDetail } from '../../../types'
import { labelRows, type WriteUpRow, writeUp } from '../../../write-up'
import { WRITE_UP } from '../product-page-styles'

type KitProductWriteUpProps = {
  product: ProductDetail
  /** The product's own "package contents" field, one item per line, as a last part. */
  contents: string
}

const asDoc = (nodes: RichTextValue['root'][]): RichTextValue => ({
  root: { type: 'root', version: 1, children: nodes },
})
const number = (i: number) => String(i + 1).padStart(2, '0')

/**
 * The product's description set as a page: an opening, then numbered parts, with "Label: value"
 * lines as quiet rows. What is in the box closes it, unless the description already says.
 */
export default function KitProductWriteUp({ product, contents }: KitProductWriteUpProps) {
  // Early returns
  const doc = descriptionDoc(product.description)
  const text = doc ? writeUp(doc) : { intro: [], parts: [] }
  const said = text.parts.some((p) => /package content|in the box/i.test(p.title))
  const box = said ? [] : labelRows(contents)
  if (text.intro.length + text.parts.length + box.length === 0) return null

  return (
    <div className={WRITE_UP.root}>
      {text.intro.length > 0 ? (
        <div className={WRITE_UP.intro}>
          <RichTextRenderer data={asDoc(text.intro)} />
        </div>
      ) : null}
      {text.parts.map((part, i) => (
        <section key={`${part.title}|${number(i)}`} className={WRITE_UP.part}>
          <span className={WRITE_UP.number} aria-hidden="true">
            {number(i)}
          </span>
          <div className={WRITE_UP.body}>
            <h3 className={WRITE_UP.title}>{part.title}</h3>
            <Rows rows={part.rows} />
            {part.nodes.length > 0 ? (
              <div className={WRITE_UP.prose}>
                <RichTextRenderer data={asDoc(part.nodes)} />
              </div>
            ) : null}
          </div>
        </section>
      ))}
      {box.length > 0 ? (
        <section className={WRITE_UP.part}>
          <span className={WRITE_UP.number} aria-hidden="true" />
          <div className={WRITE_UP.body}>
            <h3 className={WRITE_UP.title}>{copy.inTheBox}</h3>
            <Rows rows={box} />
          </div>
        </section>
      ) : null}
    </div>
  )
}

const Rows = ({ rows }: { rows: WriteUpRow[] }) =>
  rows.length > 0 ? (
    <dl className={WRITE_UP.rows}>
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines in the order they were written; two may match.
        <div key={i} className={WRITE_UP.row}>
          {row.label ? <dt className={WRITE_UP.label}>{row.label}</dt> : null}
          <dd className={WRITE_UP.value}>{row.value}</dd>
        </div>
      ))}
    </dl>
  ) : null
