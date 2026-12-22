import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import { dealsSummary } from './emi-deals-view'
import EmiLogo from './emi-logo'
import { bankLogo, PROVIDER_LOGOS } from './emi-logos'
import EmiMark from './emi-mark'
import type { EmiDealItem, EmiOffersContext } from './emi-offers-types'
import { bankName, formatRupees } from './emi-offers-view'
import { bannerLead, cardBankTiles, type EmiOpenKind, emiCards } from './emi-sheet-view'

type EmiOfferCardsProps = {
  offer: EmiOffersContext
  /** Opens the sheet: on EMI plans (at card EMI, EMI on UPI or Pay in parts), or on Offers. */
  onOpen: (kind: Exclude<EmiOpenKind, 'cheapest'> | 'offers') => void
  /** The offers line's rows (`dealItems`); none hides the line. */
  deals: EmiDealItem[]
}

/** How many bank marks the banner shows when card EMI leads. */
const CLUSTER = 4

/** Bank marks on white tiles, by Razorpay code. */
function bankMarks(codes: string[], size: 'xs') {
  return codes.map((code) => (
    <EmiLogo key={code} src={bankLogo(code)?.src ?? null} name={bankName(code)} size={size} />
  ))
}

/** The banner's words for Velocity's Pay in parts: "Pay in 3 of ₹3,334 with Velocity". */
function partsBanner(parts: number, amount: string, zeroCost: boolean) {
  return {
    tab: copy.banner.parts.tab,
    label: copy.banner.parts.label(parts, amount),
    from: copy.banner.parts.lead(parts),
    sub: [copy.banner.parts.with, zeroCost ? copy.banner.parts.noCost : null]
      .filter(Boolean)
      .join(' · '),
  }
}

/**
 * The product page's EMI & offers widget (badge look, approved 17 Dec 2026): a bold banner under
 * the price with a tab on its edge, raised letters, the lowest monthly amount in large type and a
 * filled button in the shop's own colour. With Snapmint, EMI on UPI leads (the owner wants it
 * first even when card EMI is cheaper) and card EMI is a slim strip under it with its bank marks.
 * Without Snapmint, Velocity's "Pay in 3 of ₹X with Velocity" leads (22 Dec 2026), else card EMI. Then "5 offers · save up to ₹1,500", which opens the sheet on
 * Offers, the merchant's offers line and "Secured by Razorpay", each when the app turns it on.
 */
export default function EmiOfferCards({ offer, onOpen, deals }: EmiOfferCardsProps) {
  // Render logic
  const cards = emiCards(offer)
  const tiles = cardBankTiles(offer)
  const display = offer.display
  const offersText = display?.offersText ?? null
  const securedBy = display?.securedBy ?? true
  const razorpay = offer.providers.some((p) => p.id === 'razorpay')
  const leadId = bannerLead(cards)
  const upi = leadId === 'cardless' ? cards.cardless : null
  const parts = leadId === 'parts' ? cards.parts : null
  const lead = upi ?? parts ?? cards.card
  const partsText =
    parts?.months != null
      ? partsBanner(parts.months, formatRupees(parts.monthlyPaise), parts.zeroCost)
      : null
  const leadKind = upi
    ? copy.banner.upi
    : cards.card?.noCost
      ? copy.banner.noCost
      : copy.banner.card
  const tab = upi
    ? copy.banner.tab.upi
    : partsText
      ? partsText.tab
      : cards.card?.zeroCost
        ? copy.banner.tab.noCost
        : copy.banner.tab.card
  const label = partsText
    ? partsText.label
    : lead
      ? copy.banner.label(leadKind, formatRupees(lead.monthlyPaise))
      : ''
  const openLead = upi ? 'cardless' : parts ? 'parts' : 'card'
  const slimCard = Boolean((upi || parts) && cards.card)
  const payNow =
    upi?.downPaymentPaise && display?.showDownPayment !== false
      ? copy.banner.payNow(formatRupees(upi.downPaymentPaise))
      : null
  const summary = dealsSummary(deals)
  const dealCount = copy.deals.count(summary.count)
  const dealSave = summary.bestSavingPaise
    ? copy.deals.saveUpTo(formatRupees(summary.bestSavingPaise))
    : null

  return (
    <div className="emi-widget">
      {lead ? (
        <button
          type="button"
          className={`emi-banner${upi ? ' emi-banner--upi' : ''}`}
          aria-haspopup="dialog"
          aria-label={label}
          onClick={() => onOpen(openLead)}
        >
          <span className="emi-banner__tab">{tab}</span>
          {parts?.months != null ? (
            <EmiMark text={copy.banner.parts.mark(parts.months)} />
          ) : lead.zeroCost ? (
            <EmiMark text={copy.banner.mark.zero} tag={copy.banner.mark.emi} />
          ) : (
            <EmiMark text={copy.banner.mark.emi} />
          )}
          <span className="emi-banner__text">
            <span className="emi-banner__from">{partsText?.from ?? copy.banner.from}</span>
            <span className="emi-banner__amount">
              <strong>
                {formatRupees(lead.monthlyPaise)}
                {partsText ? null : copy.banner.perMonth}
              </strong>{' '}
              {lead.months && !partsText ? (
                <span className="emi-banner__months">{copy.banner.months(lead.months)}</span>
              ) : null}
            </span>
            <span className="emi-banner__sub">
              {upi ? (
                <>
                  <EmiLogo src={PROVIDER_LOGOS.snapmint} name={copy.gateways.snapmint} size="xs" />
                  <span>{[payNow, copy.banner.noCard].filter(Boolean).join(' · ')}</span>
                </>
              ) : partsText ? (
                <>
                  <EmiLogo src={PROVIDER_LOGOS.velocity} name={copy.gateways.velocity} size="xs" />
                  <span>{partsText.sub}</span>
                </>
              ) : razorpay ? (
                <>
                  <span>{copy.banner.onCreditCards}</span>
                  <span className="emi-banner__banks">
                    {bankMarks(tiles.codes.slice(0, CLUSTER), 'xs')}
                  </span>
                </>
              ) : (
                <>
                  <EmiLogo src={PROVIDER_LOGOS.cashfree} name={copy.gateways.cashfree} size="xs" />
                  <span>{copy.banner.onCards}</span>
                </>
              )}
            </span>
          </span>
          <span className="emi-banner__cta">
            <span>
              {upi
                ? copy.banner.buyWithSnapmint
                : partsText
                  ? copy.banner.parts.cta
                  : copy.banner.viewEmiPlans}
            </span>
            <Icon name="arrow-right" size={16} />
          </span>
        </button>
      ) : null}
      {slimCard && cards.card ? (
        <button
          type="button"
          className="emi-card-line"
          aria-haspopup="dialog"
          aria-label={copy.cardLine.label(formatRupees(cards.card.monthlyPaise))}
          onClick={() => onOpen('card')}
        >
          <span className="emi-card-line__body">
            <span className="emi-card-line__text">
              {copy.cardLine.text}{' '}
              <strong>
                {formatRupees(cards.card.monthlyPaise)}
                {copy.banner.perMonth}
              </strong>
            </span>
            {cards.card.noCost ? (
              <span className="emi-badge emi-badge--good">{copy.cardLine.noCost}</span>
            ) : null}
            {razorpay ? (
              <span className="emi-card__logos">
                {bankMarks(tiles.codes, 'xs')}
                {tiles.more ? (
                  <span className="emi-card__more">{copy.cardLine.moreBanks(tiles.more)}</span>
                ) : null}
              </span>
            ) : null}
          </span>
          <span className="emi-card-line__key">{copy.banner.viewPlans}</span>
        </button>
      ) : null}
      {summary.count > 0 ? (
        <button
          type="button"
          className="emi-deals-line"
          aria-haspopup="dialog"
          aria-label={copy.deals.lineLabel(dealCount, dealSave)}
          onClick={() => onOpen('offers')}
        >
          <span className="emi-deals-line__mark" aria-hidden="true">
            {copy.offersMark}
          </span>
          <span className="emi-deals-line__text">
            <strong>{dealCount}</strong>
            {dealSave ? (
              <>
                <span aria-hidden="true"> · </span>
                <span className="emi-deals-line__save">{dealSave}</span>
              </>
            ) : null}
          </span>
          <span className="emi-banner__go">
            {copy.deals.viewOffers}
            <Icon name="arrow-right" size={14} />
          </span>
        </button>
      ) : null}
      {offersText ? (
        <p className="emi-offers-line">
          <span className="emi-offers-line__icon" aria-hidden="true">
            {copy.offersMark}
          </span>
          <span>{offersText}</span>
        </p>
      ) : null}
      {securedBy && razorpay ? (
        <p className="emi-secured">
          {copy.securedBy}
          <img src={PROVIDER_LOGOS.razorpay} alt="" className="emi-secured__mark" />
          <strong>{copy.razorpayName}</strong>
          <span aria-hidden="true">·</span>
          <span>{copy.securedNote}</span>
        </p>
      ) : null}
    </div>
  )
}
