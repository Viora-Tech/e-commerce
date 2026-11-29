/** SOURCE OF TRUTH: WhatsApp message preview — WHAT: the WhatsApp message exactly as the customer receives it: the approved template's body (the spec we submit) with its `{{n}}` filled by `templateParams`, or the plain text in test mode, and whether the merchant's note reaches them / WHY: the admin "Send payment link" preview showed the plain-text copy with the note on top, which the template send never carries (owner, 29 Nov 2026) */
import { type ChannelPreview, type Message, renderWhatsapp } from '@commerce/notifications'
import { CODE_TEMPLATES } from './code-templates'
import { whatsappTemplateSpec } from './template-specs'
import { param, templateParams } from './whatsapp'

/** A note no real message contains, to see whether a template's variables carry the note. */
const PROBE = 'note'

/** Whether the template sends the merchant's note (`custom.message`) in one of its variables. */
function templateCarriesNote(message: Pick<Message, 'template' | 'data'>): boolean {
  const data = { ...message.data, custom: { ...message.data.custom, message: PROBE } }
  return templateParams(message.template, data).some((p) => p.includes(PROBE))
}

/**
 * The message as delivered. Template mode (the normal one): the body submitted to Meta for this
 * store, variables filled the way `buildPayload` fills them; a note shows only when the template
 * carries it. Test mode (`textMode`): the plain text `buildPayload` sends, note included.
 */
export function whatsappPreview(
  message: Pick<Message, 'template' | 'data'>,
  textMode: boolean,
): ChannelPreview {
  if (textMode || CODE_TEMPLATES.has(message.template)) {
    return { text: renderWhatsapp(message.template, message.data).text, carriesNote: textMode }
  }
  const spec = whatsappTemplateSpec(message.template, message.data.storeName)
  const values = templateParams(message.template, message.data).map(param)
  const text = spec.body.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => values[Number(n) - 1] ?? '-')
  return { text, carriesNote: templateCarriesNote(message) }
}
