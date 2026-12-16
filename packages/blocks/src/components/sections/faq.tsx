import { type ReactNode, useId } from 'react'
import type { FaqSettings } from '../../sections/faq-fields'
import FaqIcon from '../faq-icon'
import RichCopy from '../rich-copy'

/** Copy is a string in storage, a React node while edited on the canvas. */
type Item = { question: ReactNode; answer: ReactNode }

type Props = FaqSettings & {
  heading: ReactNode
  items: Item[]
  /** On the Customize canvas every answer is open, so it can be clicked and edited. */
  editing?: boolean | undefined
}

// Port of sections/collapsible-content.liquid: native disclosure rows, no script.
export default function Faq({
  heading,
  items,
  openFirst = false,
  multiOpen = true,
  icon = 'plus',
  editing = false,
}: Props) {
  // Hooks
  const name = useId()

  return (
    <div className="faq page-width">
      {heading ? <h2 className="faq__heading h2">{heading}</h2> : null}
      <div className="faq__list">
        {items.map((q, i) => (
          <details
            // biome-ignore lint/suspicious/noArrayIndexKey: merchant-edited rows carry no id and never reorder between renders.
            key={i}
            className="faq__item group/faq"
            // One name on all of them: the browser keeps a single one open.
            name={multiOpen || editing ? undefined : name}
            open={editing || (openFirst && i === 0) || undefined}
          >
            {icon === 'chevron' ? (
              <summary className="faq__question h5 items-center after:hidden">
                {q.question}
                <FaqIcon kind="chevron" />
              </summary>
            ) : (
              <summary className="faq__question h5">{q.question}</summary>
            )}
            <RichCopy value={q.answer} className="faq__answer text-body" />
          </details>
        ))}
      </div>
    </div>
  )
}
