'use client'

import {
  type EmiOffersConfig,
  type EmiWidgetSettings,
  emiDisplayOf,
  emiOfferFor,
} from '@commerce/plugin-emi/offer'
import { ArrowRight } from '@commerce/ui/icons'
import DataCard from '@/components/layout/data-card'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { formatPaise } from '@/lib/money'

type EmiPreviewProps = {
  form: EmiWidgetSettings
  /** The sample product price. */
  samplePaise: number
}

/** The four bank tiles the card EMI card shows (`FEATURED_BANKS` in `@commerce/blocks`). */
const TILES = ['HDFC', 'ICIC', 'SBIN', 'UTIB']

/** A sample "+N banks": Razorpay lists about thirty card EMI banks. */
const SAMPLE_MORE = 30

/** A monthly amount in whole rupees, as the storefront rounds it. */
function amount(paise: number): string {
  return formatPaise(Math.round(paise / 100) * 100)
}

/**
 * The config the storefront would build from these settings, every provider turned on taken as
 * ready (the bank list is not read here, so amounts are the plain estimate from the price).
 */
function previewConfig(form: EmiWidgetSettings): EmiOffersConfig {
  return {
    minPricePaise: form.minPricePaise,
    providers: form.providers.map((id) =>
      id === 'razorpay'
        ? { id, razorpayKeyId: null, minPaise: form.razorpay.minOrderPaise }
        : id === 'snapmint'
          ? { id, terms: null, minPaise: form.snapmint.minOrderPaise }
          : { id },
    ),
    display: emiDisplayOf(form),
    placements: form.placements,
  }
}

/**
 * The live preview beside the settings (Figma frame 3): the product page's two cards for a sample
 * price, worked out by the app's own offer logic from the unsaved settings, with the offers line
 * and the "Secured by Razorpay" line as switched. A sketch of the storefront widget in the
 * admin's styles; the storefront draws it in the theme's.
 */
export default function EmiPreview({ form, samplePaise }: EmiPreviewProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const p = copy.preview
  const config = previewConfig(form)
  const offer =
    form.enabled && form.placements.productPage ? emiOfferFor(config, samplePaise) : null
  const cardOffers = offer?.providers.filter((o) => o.id !== 'snapmint') ?? []
  const snapmint = offer?.providers.find((o) => o.id === 'snapmint') ?? null
  const card =
    cardOffers.length > 0
      ? {
          monthlyPaise: Math.min(...cardOffers.map((o) => o.monthlyPaise)),
          noCost: cardOffers.some((o) => o.plans.some((plan) => plan.noCost === true)),
        }
      : null
  const razorpay = cardOffers.some((o) => o.id === 'razorpay')
  const display = config.display

  return (
    <DataCard title={p.title} bodyClassName="flex flex-col gap-3">
      <div className="flex flex-col gap-3 rounded-lg bg-foreground p-4 text-background">
        <span className="text-caption opacity-70">{p.product(formatPaise(samplePaise))}</span>
        <span className="text-xl font-semibold">{formatPaise(samplePaise)}</span>
        {offer ? (
          <div className="grid grid-cols-2 gap-2">
            {card ? (
              <div className="flex flex-col items-start gap-2 rounded-lg border border-background/20 p-3">
                <span
                  className={
                    card.noCost
                      ? 'rounded-full bg-success/20 px-2 text-caption text-success'
                      : 'rounded-full border border-background/30 px-2 text-caption opacity-80'
                  }
                >
                  {card.noCost ? p.noCost : p.card}
                </span>
                <span className="text-caption opacity-80">
                  {p.from}{' '}
                  <strong className="text-body opacity-100">{amount(card.monthlyPaise)}</strong>
                  {p.perMonth}
                </span>
                {razorpay ? (
                  <span className="flex items-center gap-1">
                    {TILES.map((code) => (
                      <span
                        key={code}
                        className="grid size-6 place-items-center rounded bg-white p-0.5"
                      >
                        {/* biome-ignore lint/performance/noImgElement: a small fixed logo from public/ */}
                        <img
                          src={`/emi-logos/marks/${code}.png`}
                          alt=""
                          className="size-full object-contain"
                        />
                      </span>
                    ))}
                    <span className="rounded border border-background/30 px-1 text-caption opacity-80">
                      {p.more(SAMPLE_MORE)}
                    </span>
                  </span>
                ) : null}
                <span className="flex items-center gap-1 text-caption font-medium">
                  {p.viewPlans}
                  <ArrowRight className="size-3" />
                </span>
              </div>
            ) : null}
            {snapmint ? (
              <div className="flex flex-col items-start gap-2 rounded-lg border border-background/20 p-3">
                <span className="rounded-full bg-primary/25 px-2 text-caption">{p.cardless}</span>
                <span className="text-caption opacity-80">
                  {p.from}{' '}
                  <strong className="text-body opacity-100">{amount(snapmint.monthlyPaise)}</strong>
                  {p.perMonth}
                </span>
                <span className="h-6 w-16 rounded bg-white px-1.5 py-1">
                  {/* biome-ignore lint/performance/noImgElement: a small fixed logo from public/ */}
                  <img src="/emi-logos/snapmint.png" alt="" className="size-full object-contain" />
                </span>
                <span className="flex items-center gap-1 text-caption font-medium">
                  {p.viewPlans}
                  <ArrowRight className="size-3" />
                </span>
              </div>
            ) : null}
          </div>
        ) : (
          <span className="text-caption opacity-70">{p.nothing}</span>
        )}
        {offer && display?.offersText ? (
          <span className="rounded-lg border border-primary/40 bg-primary/15 px-3 py-2 text-caption">
            {display.offersText}
          </span>
        ) : null}
        {offer && razorpay && display?.securedBy ? (
          <span className="text-caption opacity-60">{p.secured}</span>
        ) : null}
      </div>
      <p className="text-caption text-muted-foreground">{p.note}</p>
    </DataCard>
  )
}
