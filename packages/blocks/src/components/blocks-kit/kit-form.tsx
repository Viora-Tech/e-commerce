import { blocksKitContent as copy } from '../../data/blocks-kit'
import { asSlot } from '../../slot-types'
import { BUTTON } from '../blocks-theme/blocks-theme-styles'
import KitFormStatus from './kit-form-status'

export type KitFormProps = {
  id?: string | undefined
  /** The fields: Form field blocks (and any other blocks between them). */
  content: unknown
  button: string
  thanks: string
  error: string
  editing?: boolean | undefined
}

/** Where every kit form posts: the Forms app's contact handler (the same one Liquid forms use). */
const ACTION = '/theme-actions/contact'

/**
 * A form group: its Form field blocks and a send button. It posts to the store's Forms app
 * (`contact[...]` names, the spam trap Liquid forms carry), so it works with no script; the page
 * comes back with `?form_posted=contact` and the status line says thanks.
 */
export default function KitForm({ id, content, button, thanks, error, editing }: KitFormProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <form
      data-block-id={id}
      method="post"
      action={editing ? undefined : ACTION}
      className="flex w-full flex-col gap-4"
    >
      <input type="hidden" name="form_type" value="contact" />
      <div hidden aria-hidden="true">
        <input
          type="text"
          name="contact_website"
          tabIndex={-1}
          autoComplete="off"
          defaultValue=""
        />
      </div>
      <Content className="flex flex-col gap-4" minEmptyHeight={64} />
      <KitFormStatus thanks={thanks} error={error} />
      <button type="submit" className={`${BUTTON.base} ${BUTTON.default} self-start`}>
        {button || copy.form.button}
      </button>
    </form>
  )
}
