/** The Automations page's form for one automation: from a saved row or the defaults (pure). */
import type { SocialAutomation, SocialNetwork } from './social-types'

export type AutomationKind = SocialAutomation['kind']
export type CaptionStyleForm = SocialAutomation['captionStyle']

export type AutomationForm = {
  kind: AutomationKind
  enabled: boolean
  networks: SocialNetwork[]
  approveFirst: boolean
  delayMinutes: number
  days: number[]
  windowFrom: string
  windowTo: string
  productSource: SocialAutomation['productSource']
  collectionId: string | null
  noRepeatDays: number
  postsPerDay: number
  captionStyle: CaptionStyleForm
}

const STYLE: CaptionStyleForm = {
  mode: 'ai',
  tone: 'friendly',
  emoji: 'few',
  hashtagCount: 8,
  includePrice: false,
  cta: '',
}

/** The saved automation of this kind, or the backend's defaults (Tue, Thu, Sat; 11:00 to 21:00). */
export function automationForm(
  kind: AutomationKind,
  saved: SocialAutomation | undefined,
): AutomationForm {
  if (saved) {
    return {
      kind,
      enabled: saved.enabled,
      networks: saved.networks.length ? saved.networks : ['instagram', 'facebook'],
      approveFirst: saved.approveFirst,
      delayMinutes: saved.delayMinutes,
      days: saved.days,
      windowFrom: saved.windowFrom,
      windowTo: saved.windowTo,
      productSource: saved.productSource,
      collectionId: saved.collectionId,
      noRepeatDays: saved.noRepeatDays,
      postsPerDay: saved.postsPerDay,
      captionStyle: saved.captionStyle,
    }
  }
  return {
    kind,
    enabled: false,
    networks: ['instagram', 'facebook'],
    approveFirst: false,
    delayMinutes: 30,
    days: [2, 4, 6],
    windowFrom: '11:00',
    windowTo: '21:00',
    productSource: 'newest',
    collectionId: null,
    noRepeatDays: 30,
    postsPerDay: kind === 'routine' ? 1 : 5,
    captionStyle: STYLE,
  }
}

/** The API input: accounts follow the networks (every connected account of each). */
export const automationInput = (f: AutomationForm) => ({
  ...f,
  accountIds: [],
  skipSoldOut: true,
  collectionId: f.productSource === 'collection' ? f.collectionId : null,
})

/** "11:00" choices for the posting-hours selects, every hour. */
export const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`)
