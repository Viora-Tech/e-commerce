/**
 * Cookie banner (`sections/cookie-banner.liquid`): its place, words and buttons. What each answer
 * allows, and for how long it is kept, is the store's own (Settings, Customer privacy).
 */
import type { Ctx, LiquidProps, Node } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
/** The live copy's message ends with this twice. */
const REOPEN = 'You can change this any time. '

export function cookieBanner(p: LiquidProps, { n }: Ctx): Node {
  return n('CookieBanner', {
    position: text(p.position) || 'bar',
    message: text(p.message).replace(`${REOPEN}You can change`, 'You can change'),
    policyLink: text(p.policy_link),
    policyLabel: text(p.policy_label),
    acceptLabel: text(p.accept_label),
    declineLabel: text(p.decline_label),
    showPreferences: p.show_preferences !== false,
    preferencesLabel: text(p.preferences_label),
    delay: typeof p.delay === 'number' ? p.delay : 1,
    noHeading: true,
    flush: true,
    solidAccept: true,
  })
}
