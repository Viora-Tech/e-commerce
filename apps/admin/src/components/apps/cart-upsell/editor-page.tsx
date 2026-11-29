'use client'

import { type CartDrawerConfig, defaultCartDrawerConfig } from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import EditorActions from './editor-actions'
import EditorPanel from './editor-panel'
import EditorPreview from './editor-preview'
import { type ConfigPatch, snapshot } from './editor-state'
import EditorTree, { type EditorPick } from './editor-tree'

type EditorBodyProps = {
  initial: CartDrawerConfig
  live: boolean
  /** Version A, or the A/B test's Version B (`?version=b`). */
  version: 'a' | 'b'
  /** A cart from the carts list (`?cart=`), else null. */
  cartId: string | null
  role: 'a' | 'b' | null
  /** The section to open first (`?section=`), from the home's Setup guide. */
  start: EditorPick
}

const HOME = '/apps/cart-upsell'

/** A card column that scrolls by itself on wide screens. */
const COLUMN = 'min-w-0 rounded-xl border border-line bg-card lg:min-h-0 lg:overflow-y-auto'

/** `?version=b` edits the A/B test's Version B; anything else Version A. */
const versionOf = (v: string | null): 'a' | 'b' => (v === 'b' ? 'b' : 'a')

/** Sections the home links straight to; anything else opens Rewards. */
const OPENABLE: readonly EditorPick[] = ['design', 'rewards', 'upsells', 'addons', 'timer']
const sectionOf = (v: string | null): EditorPick => OPENABLE.find((s) => s === v) ?? 'rewards'

/**
 * The cart editor (Upcart's and Shopify's theme editor layout): it fills the window under a fixed
 * header row (back, title, status, Save draft, Publish); the section tree with switches and drag
 * on the left, the selected section's settings in the middle, the live drawer preview (desktop or
 * phone, with items or empty) taking the rest. Each column scrolls by itself; nothing reaches
 * shoppers until Publish.
 */
export default function CartUpsellEditorPage() {
  // Hooks
  const copy = useCopy(cartUpsellContent)
  const params = useSearchParams()
  const state = useLoad(
    () =>
      api.cartUpsell.state(
        params.get('cart')
          ? { cartId: params.get('cart') as string, version: 'a' }
          : { version: versionOf(params.get('version')) },
      ),
    [params.get('cart'), params.get('version')],
  )

  // Early returns
  if (state.failed) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.editor.title} back={{ label: copy.editor.back, href: HOME }} />
        <LoadFailedState
          size="page"
          heading={copy.home.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }
  if (!state.data) return <SectionPageSkeleton cards={3} title={copy.editor.title} />
  if (!state.data.draft) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.editor.title} back={{ label: copy.editor.back, href: HOME }} />
        <div className="flex flex-col items-start gap-3 rounded-xl border border-line bg-card p-6">
          <p className="text-body-strong">{copy.home.startTitle}</p>
          <p className="text-body text-muted-foreground">{copy.home.startBody}</p>
          <Button nativeButton={false} render={<Link href={`${HOME}/setup`} />}>
            {copy.home.start}
          </Button>
        </div>
      </div>
    )
  }

  // Render logic
  return (
    <EditorBody
      initial={state.data.draft ?? defaultCartDrawerConfig()}
      live={state.data.live !== null}
      version={state.data.version}
      cartId={params.get('cart')}
      role={state.data.role}
      start={sectionOf(params.get('section'))}
    />
  )
}

function EditorBody({ initial, live, version, cartId, role, start }: EditorBodyProps) {
  // Hooks
  const { editor: copy } = useCopy(cartUpsellContent)
  const [config, setConfig] = useState(initial)
  const [saved, setSaved] = useState(snapshot(initial))
  const [selected, setSelected] = useState<EditorPick>(start)
  const [isLive, setIsLive] = useState(live)
  const products = useLoad(() => api.cartUpsell.previewProducts({ ids: [] }))
  const theme = useLoad(() => api.cartUpsell.themeLook())
  const picked = useLoad(
    () =>
      config.upsells.productIds.length
        ? api.cartUpsell.previewProducts({ ids: config.upsells.productIds })
        : Promise.resolve([]),
    [config.upsells.productIds.join(',')],
  )

  // Event handlers
  const handleChange = (patch: ConfigPatch) => setConfig((c) => patch(c))

  const handleSaved = (next: CartDrawerConfig, published: boolean) => {
    setConfig(next)
    setSaved(snapshot(next))
    if (published) setIsLive(true)
  }

  // Render logic
  const dirty = snapshot(config) !== saved
  // `data-page-fill`: from md the admin panel's boxes give this page the window's height
  // (lib/page-fill), so the page never scrolls and each column scrolls inside itself.
  return (
    <div data-page-fill className="flex flex-col gap-4 md:min-h-0 md:flex-1">
      <PageHeader
        title={version === 'b' ? `${copy.title} · B` : copy.title}
        back={{ label: copy.back, href: HOME }}
        actions={
          <EditorActions
            config={config}
            dirty={dirty}
            live={isLive}
            version={version}
            cartId={cartId}
            role={role}
            onSaved={handleSaved}
          />
        }
      />
      <div className="grid gap-4 md:min-h-0 md:flex-1 md:overflow-y-auto lg:grid-cols-[15rem_24rem_minmax(0,1fr)] lg:overflow-visible">
        <aside className={`${COLUMN} p-2`}>
          <EditorTree
            sections={config.sections}
            selected={selected}
            onSelect={setSelected}
            onChange={(sections) => handleChange((c) => ({ ...c, sections }))}
          />
        </aside>
        <section className={`${COLUMN} p-4`}>
          <EditorPanel section={selected} config={config} onChange={handleChange} />
        </section>
        <section className="flex min-w-0 flex-col max-lg:h-[44rem] lg:min-h-0">
          <EditorPreview
            config={config}
            theme={theme.data ?? null}
            products={products.data ?? []}
            picked={picked.data ?? []}
          />
        </section>
      </div>
    </div>
  )
}
