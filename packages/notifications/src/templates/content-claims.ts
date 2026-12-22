import type { TemplateData } from '../types'
import type { TemplateCopy } from './content-parts'

/**
 * The shop wrote on a warranty claim's thread (`claim_message`): the customer gets the message
 * and a button back to the claim page, where they can answer. `custom.message` is the shop's text
 * and `returnInfo.label` the claim (R-14). Like every email word, English only.
 */
export const claimWords = {
  kicker: (label: string | undefined) => (label ? `Claim ${label} · New message` : 'New message'),
  from: (store: string) => `${store} wrote`,
  openClaim: 'Open your claim',
  replyNote: 'Answer on the claim page. We email you again when we reply.',
}

const claim = (d: TemplateData): string => d.returnInfo?.label ?? `for order #${d.orderNumber}`

const greet = (d: TemplateData): string => (d.customerName ? `Hi ${d.customerName}` : 'Hi')

export const claimTemplates = {
  claim_message: {
    subject: (d) => `Update on your claim ${claim(d)}`,
    heading: (d) => `${greet(d)}, there is an update on your claim.`,
    intro: (d) =>
      `${d.storeName} wrote about your warranty claim ${claim(d)} (order #${d.orderNumber}).`,
    outro: (d) =>
      `${claimWords.replyNote}${d.actionUrl ? `\n\n${claimWords.openClaim}: ${d.actionUrl}` : ''}`,
    whatsapp: (d) =>
      `${d.storeName}: there is an update on your claim ${claim(d)}. ${d.actionUrl ?? ''}`.trim(),
  },
} satisfies Record<'claim_message', TemplateCopy>
