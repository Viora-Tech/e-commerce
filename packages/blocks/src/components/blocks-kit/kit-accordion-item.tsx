import { asSlot } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'
import Icon from '../icon'

export type KitAccordionItemProps = {
  id?: string | undefined
  title: string
  /** Open when the page loads. */
  open: boolean
  content: unknown
  editing?: boolean | undefined
}

/**
 * One accordion row: a title that opens and closes its blocks. Native `<details>`, so it works
 * with no script; in the editor it stays open so its blocks can be picked.
 */
export default function KitAccordionItem({
  id,
  title,
  open,
  content,
  editing,
}: KitAccordionItemProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <details data-block-id={id} open={open || editing} className="group/acc">
      <summary
        className={`flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-(family-name:--font-heading) text-(--foreground) [&::-webkit-details-marker]:hidden ${BK.focus}`}
      >
        <span>{title}</span>
        <span className="transition-transform group-open/acc:rotate-45">
          <Icon name="plus" size={18} />
        </span>
      </summary>
      <Content className={`flex flex-col gap-3 pb-4 ${BK.body}`} minEmptyHeight={48} />
    </details>
  )
}
