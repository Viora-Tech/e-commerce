'use client'

import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import {
  type DrawerColours,
  DrawerColoursSchema,
  defaultCartDrawerConfig,
  drawerColoursActive,
  themeDrawerColours,
  withDrawerColours,
} from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import StatusChip from '@/components/layout/status-chip'
import { cartUpsellSettingsContent } from '@/data/cart-upsell-settings'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import DrawerColoursCard from './drawer-colours-card'
import EditorPreview from './editor-preview'
import CartUpsellHelpSection from './help-section'

const HOME = '/apps/cart-upsell'
const PAGE = 'mx-auto flex w-full max-w-[68rem] flex-col gap-6'
const HEX = /^#[0-9a-f]{6}$/i

/** A theme colour as `#rrggbb` for the colour rows; a CSS value that is not one reads as `fallback`. */
const hexOr = (v: string, fallback: string) => (HEX.test(v) ? v.toLowerCase() : fallback)

/** Nothing saved yet: the theme's colours. */
const coloursDefault = (): DrawerColours => DrawerColoursSchema.parse({})

/** The cart the preview draws: Version A's draft (else live, else the default) and its picked upsells. */
async function loadPreviewDrawer() {
  const s = await api.cartUpsell.state({ version: 'a' })
  const config = s.draft ?? s.live ?? defaultCartDrawerConfig()
  const ids = config.upsells.productIds
  const picked = ids.length ? await api.cartUpsell.previewProducts({ ids }) : []
  return { config, picked }
}

/**
 * The Cart drawer app's Settings (Figma 29 Nov 2026): Drawer colours (the theme's, or the
 * merchant's own button, button text, progress bar & savings and background) beside a live
 * drawer preview, then Help. The colours are store-wide: every cart and the A/B test's Version B
 * use them. The old /help link opens this page too.
 */
export default function CartUpsellSettingsPage() {
  // Hooks
  const copy = useCopy(cartUpsellSettingsContent)
  const state = useLoad(() => api.cartUpsell.drawerColours())

  // Early returns
  if (state.failed) {
    return (
      <div className={PAGE}>
        <PageHeader title={copy.title} back={{ label: copy.back, href: HOME }} />

        <LoadFailedState
          size="page"
          heading={copy.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
        <CartUpsellHelpSection />
      </div>
    )
  }
  if (!state.data) return <SectionPageSkeleton cards={2} title={copy.title} />

  // Render logic
  return <SettingsForm initial={state.data.colours} theme={state.data.theme} />
}

/** The colours form and preview once the saved colours and the theme are in. */
function SettingsForm({ initial, theme }: { initial: DrawerColours | null; theme: DrawerTheme }) {
  // Hooks
  const copy = useCopy(cartUpsellSettingsContent)
  const [value, setValue] = useState<DrawerColours>(() => initial ?? coloursDefault())
  const [saved, setSaved] = useState(() => JSON.stringify(initial ?? coloursDefault()))
  const [busy, setBusy] = useState(false)
  const drawer = useLoad(loadPreviewDrawer)
  const products = useLoad(() => api.cartUpsell.previewProducts({ ids: [] }))

  // Event handlers
  const handleSave = async () => {
    setBusy(true)
    try {
      const next = (await api.cartUpsell.saveDrawerColours(value)) ?? value
      setValue(next)
      setSaved(JSON.stringify(next))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const raw = themeDrawerColours(theme)
  const themeHex = {
    button: hexOr(raw.button, '#111111'),
    buttonText: hexOr(raw.buttonText, '#ffffff'),
    savings: hexOr(raw.savings, '#16a34a'),
    background: hexOr(raw.background, '#ffffff'),
  }
  const own = drawerColoursActive(value)
  return (
    <div className={PAGE}>
      <PageHeader
        title={copy.title}
        back={{ label: copy.back, href: HOME }}
        actions={
          <Button variant="outline" nativeButton={false} render={<Link href={`${HOME}/editor`} />}>
            {copy.openEditor}
          </Button>
        }
        save={{ dirty: JSON.stringify(value) !== saved, saving: busy, onSave: handleSave }}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
        <DrawerColoursCard value={value} theme={themeHex} onChange={setValue} />
        <DataCard
          title={copy.preview.title}
          action={
            <StatusChip tone={own ? 'info' : 'success'}>
              {own ? copy.preview.yours : copy.preview.theme}
            </StatusChip>
          }
        >
          <div className="flex flex-col gap-2">
            <EditorPreview
              config={drawer.data?.config ?? defaultCartDrawerConfig()}
              theme={withDrawerColours(theme, value)}
              compact
              products={products.data ?? []}
              picked={drawer.data?.picked ?? []}
            />
            <p className="text-caption text-muted-foreground">{copy.preview.caption}</p>
          </div>
        </DataCard>
      </div>
      <CartUpsellHelpSection />
    </div>
  )
}
