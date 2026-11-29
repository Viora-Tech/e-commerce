'use client'

import {
  type CartBreakOffer,
  type CartBundle,
  type CartDrawerConfig,
  MAX_BREAK_OFFERS,
  MAX_BUNDLES,
  newTierId,
} from '@commerce/core/cart-upsell'
import { BadgePercent, Boxes } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import BreakOfferEditor from './break-offer-editor'
import BundleEditor from './bundle-editor'
import EditorActions from './editor-actions'
import { snapshot } from './editor-state'
import PostPurchaseCard from './post-purchase-card'
import TileTitle from './tile-title'

type OffersBodyProps = { initial: CartDrawerConfig; live: boolean }

const HOME = '/apps/cart-upsell'

/**
 * The app's Offers page: quantity breaks and frequently bought together on product pages, and
 * the post-purchase offer on the order page, each in its own card. They are part of the cart
 * drawer's draft, so Save draft and Publish work as in the editor (Publish writes the discounts).
 */
export default function CartUpsellOffersPage() {
  // Hooks
  const { offers: copy } = useCopy(cartUpsellExtrasContent)
  const state = useLoad(() => api.cartUpsell.state({ version: 'a' }))

  // Early returns
  if (state.failed) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.title} back={{ label: copy.back, href: HOME }} />
        <LoadFailedState
          size="page"
          heading={copy.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }
  if (!state.data) return <SectionPageSkeleton cards={3} title={copy.title} />
  if (!state.data.draft) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.title} back={{ label: copy.back, href: HOME }} />
        <p className="text-body text-muted-foreground">{copy.notSetUp}</p>
      </div>
    )
  }

  // Render logic
  return <OffersBody initial={state.data.draft} live={state.data.live !== null} />
}

function OffersBody({ initial, live }: OffersBodyProps) {
  // Hooks
  const { offers: copy } = useCopy(cartUpsellExtrasContent)
  const [config, setConfig] = useState(initial)
  const [saved, setSaved] = useState(snapshot(initial))
  const [isLive, setIsLive] = useState(live)

  // Event handlers
  const handleOffers = (patch: Partial<CartDrawerConfig['productOffers']>) =>
    setConfig((c) => ({ ...c, productOffers: { ...c.productOffers, ...patch } }))

  const handleBundles = (bundles: CartBundle[]) => handleOffers({ bundles })
  const handleBreaks = (breaks: CartBreakOffer[]) => handleOffers({ breaks })

  const handleAddBundle = () =>
    handleBundles([
      ...config.productOffers.bundles,
      {
        id: newTierId(),
        productId: '',
        itemIds: [],
        title: copy.bundles.title,
        discount: { method: 'percent', value: 1000 },
        discountId: null,
      },
    ])

  const handleAddBreak = () =>
    handleBreaks([
      ...config.productOffers.breaks,
      {
        id: newTierId(),
        productIds: [],
        title: copy.breaks.defaultTitle,
        tiers: [1, 2, 3].map((q, i) => ({
          quantity: q,
          percent: [0, 1000, 1500][i] ?? 0,
          label: copy.breaks.defaultLabel(q),
          popular: q === 2,
          discountId: null,
        })),
      },
    ])

  const handleSaved = (next: CartDrawerConfig, published: boolean) => {
    setConfig(next)
    setSaved(snapshot(next))
    if (published) setIsLive(true)
  }

  // Render logic
  const po = config.productOffers
  return (
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <PageHeader
        title={copy.title}
        summary={copy.summary}
        back={{ label: copy.back, href: HOME }}
        actions={
          <EditorActions
            config={config}
            dirty={snapshot(config) !== saved}
            live={isLive}
            onSaved={handleSaved}
          />
        }
      />
      <DataCard
        title={
          <TileTitle icon={BadgePercent} tone={TILE.offers}>
            {copy.breaks.title}
          </TileTitle>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-body text-muted-foreground">{copy.breaks.body}</p>
          <SwitchRow
            label={copy.autoPlace}
            description={copy.autoPlaceHelp}
            checked={po.autoPlace}
            onChange={(on) => handleOffers({ autoPlace: on })}
          />
          {po.breaks.map((o) => (
            <BreakOfferEditor
              key={o.id}
              offer={o}
              onChange={(next) => handleBreaks(po.breaks.map((x) => (x.id === o.id ? next : x)))}
              onRemove={() => handleBreaks(po.breaks.filter((x) => x.id !== o.id))}
            />
          ))}
          {po.breaks.length < MAX_BREAK_OFFERS ? (
            <Button variant="outline" onClick={handleAddBreak}>
              {copy.breaks.add}
            </Button>
          ) : null}
        </div>
      </DataCard>
      <DataCard
        title={
          <TileTitle icon={Boxes} tone={TILE.offers}>
            {copy.bundles.title}
          </TileTitle>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-body text-muted-foreground">{copy.bundles.body}</p>
          {po.bundles.map((b) => (
            <BundleEditor
              key={b.id}
              bundle={b}
              onChange={(next) => handleBundles(po.bundles.map((x) => (x.id === b.id ? next : x)))}
              onRemove={() => handleBundles(po.bundles.filter((x) => x.id !== b.id))}
            />
          ))}
          {po.bundles.length < MAX_BUNDLES ? (
            <Button variant="outline" onClick={handleAddBundle}>
              {copy.bundles.add}
            </Button>
          ) : null}
        </div>
      </DataCard>
      <PostPurchaseCard
        value={config.postPurchase}
        onChange={(postPurchase) => setConfig((c) => ({ ...c, postPurchase }))}
      />
    </div>
  )
}
