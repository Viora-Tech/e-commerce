import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import EmiLogo from './emi-logo'
import { bankLogo, PROVIDER_LOGOS, SNAPMINT_WORDMARK } from './emi-logos'
import type { EmiOffersContext } from './emi-offers-types'
import { bankName, formatRupees } from './emi-offers-view'
import { cardBankTiles, emiCards } from './emi-sheet-view'

type EmiOfferCardsProps = {
  offer: EmiOffersContext
  /** Opens the sheet on the card EMI tabs or the cardless one. */
  onOpen: (kind: 'card' | 'cardless') => void
}

/**
 * The product page's EMI widget (Figma "EMI · Redesign" 1a, 1b): two cards side by side, stacked
 * on phones. Card EMI: a "No Cost EMI" badge (only when the merchant made some months free) or
 * "EMI on cards", "from ₹X/month", four bank tiles with "+N banks", View plans. Cardless EMI ·
 * Pay later: Snapmint's wordmark, "from ₹X/month", View plans. A card hides when its provider
 * has no plan for the price. Then the merchant's offers line and the "Secured by Razorpay" line,
 * each when the app turns it on.
 */
export default function EmiOfferCards({ offer, onOpen }: EmiOfferCardsProps) {
  // Render logic
  const cards = emiCards(offer)
  const tiles = cardBankTiles(offer)
  const display = offer.display
  const offersText = display?.offersText ?? null
  const securedBy = display?.securedBy ?? true
  const razorpay = offer.providers.some((p) => p.id === 'razorpay')
  const cardKind = cards.card?.noCost ? copy.cards.noCost : copy.cards.card

  return (
    <div className="emi-widget">
      <div className={`emi-cards${cards.card && cards.cardless ? '' : ' emi-cards--one'}`}>
        {cards.card ? (
          <button
            type="button"
            className="emi-card"
            aria-haspopup="dialog"
            aria-label={copy.cards.cardLabel(cardKind, formatRupees(cards.card.monthlyPaise))}
            onClick={() => onOpen('card')}
          >
            <span className={`emi-badge${cards.card.noCost ? ' emi-badge--good' : ''}`}>
              {cardKind}
            </span>
            <span className="emi-card__from">
              {copy.cards.from} <strong>{formatRupees(cards.card.monthlyPaise)}</strong>
              <span className="emi-card__per">{copy.cards.perMonth}</span>
            </span>
            {razorpay ? (
              <span className="emi-card__logos">
                {tiles.codes.map((code) => (
                  <EmiLogo
                    key={code}
                    src={bankLogo(code)?.src ?? null}
                    name={bankName(code)}
                    size="sm"
                  />
                ))}
                {tiles.more ? (
                  <span className="emi-card__more">{copy.cards.moreBanks(tiles.more)}</span>
                ) : null}
              </span>
            ) : null}
            <span className="emi-card__go">
              {copy.cards.viewPlans}
              <Icon name="arrow-right" size={14} />
            </span>
          </button>
        ) : null}
        {cards.cardless ? (
          <button
            type="button"
            className="emi-card"
            aria-haspopup="dialog"
            aria-label={copy.cards.cardLabel(
              copy.cards.cardless,
              formatRupees(cards.cardless.monthlyPaise),
            )}
            onClick={() => onOpen('cardless')}
          >
            <span className="emi-badge emi-badge--later">{copy.cards.cardless}</span>
            <span className="emi-card__from">
              {copy.cards.from} <strong>{formatRupees(cards.cardless.monthlyPaise)}</strong>
              <span className="emi-card__per">{copy.cards.perMonth}</span>
            </span>
            <span className="emi-card__logos">
              <span className="emi-wordmark" aria-hidden="true">
                <img src={SNAPMINT_WORDMARK} alt="" loading="lazy" decoding="async" />
              </span>
            </span>
            <span className="emi-card__go">
              {copy.cards.viewPlans}
              <Icon name="arrow-right" size={14} />
            </span>
          </button>
        ) : null}
      </div>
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
