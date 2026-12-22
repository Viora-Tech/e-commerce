import type { TemplateId } from '../../types'
import { claimWords as w } from '../content-claims'
import type { Composer } from './index'
import { button, muted, present } from './order'

/**
 * A warranty claim's thread message from the shop: the message in a quote box (accent, the
 * store's voice), one button back to the claim page, then how to answer.
 */
const claimMessage: Composer = (d, action) => {
  const text = d.custom?.message?.trim()
  return {
    eyebrow: w.kicker(d.returnInfo?.label),
    ownsNote: true,
    blocks: present([
      text ? { kind: 'quote', label: w.from(d.storeName), text, tone: 'accent' } : null,
      button(action),
      muted(w.replyNote),
    ]),
  }
}

export const claimComposers: Partial<Record<TemplateId, Composer>> = {
  claim_message: claimMessage,
}
