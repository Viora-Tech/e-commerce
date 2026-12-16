/** SOURCE OF TRUTH: what one page-view beacon records — WHAT: `readVisit`, the visit's source, the touch its cart and order keep, and the last Meta ad click beside it / WHY: a shopper who lands from an ad and says yes to cookies two pages later was recorded from that later page ("Direct"); the landing kept in the browser is where the visit really began */
import { type KeptLanding, newestAdClick } from './ad-click'
import {
  type Attribution,
  type AttributionVisit,
  attributionFromVisit,
  pickAttribution,
  SESSION_IDLE_MS,
} from './attribution'

export type VisitTouches = {
  /** Where this visit came from: one Sessions row. */
  current: Attribution
  /** What the cart and order carry: the last non-direct touch, with the ad click beside it. */
  picked: Attribution
  /** An ad click not recorded for this visitor before. */
  newAdClick: boolean
}

/** The newest touch that names a source; direct visits never replace one. */
function newestNamed(...touches: (Attribution | null)[]): Attribution | null {
  return (
    touches
      .filter((t): t is Attribution => t !== null && t.channel !== 'direct')
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0] ?? null
  )
}

/**
 * The touches for one page view. `kept` is the ad landing the browser kept while the banner was
 * unanswered (only sent after a yes). A page with no source of its own, less than 30 minutes
 * after that landing, is the same visit, so the visit came from the ad; later than that the ad is
 * an earlier touch, which still beats a direct visit. `adClicks: false` (no yes to marketing)
 * keeps no ad click at all, an earlier one included.
 */
export function readVisit(
  input: AttributionVisit & {
    kept: KeptLanding | null
    previous: Attribution | null
    adClicks: boolean
    now: Date
  },
): VisitTouches {
  const { kept: sent, previous, adClicks, now, ...visit } = input
  const kept = adClicks ? sent : null
  const here = attributionFromVisit({ ...visit, now })
  const landed = kept
    ? attributionFromVisit({ landingUrl: kept.url, storeHost: visit.storeHost, now: kept.at })
    : null
  const sameVisit =
    landed !== null &&
    here.channel === 'direct' &&
    now.getTime() - new Date(landed.at).getTime() < SESSION_IDLE_MS
  const current = sameVisit ? landed : here
  const adClick = adClicks
    ? newestAdClick({
        href: visit.landingUrl,
        kept,
        previous: previous?.adClick,
        now,
        repeatMs: SESSION_IDLE_MS,
      })
    : null
  return {
    current,
    picked: {
      ...pickAttribution(current, newestNamed(landed, previous), now),
      adClick: adClick ?? undefined,
    },
    newAdClick: adClick !== null && adClick.at !== previous?.adClick?.at,
  }
}
