'use client'

import {
  type CartDrawerConfig,
  type CartSectionKey,
  defaultCartDrawerConfig,
} from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@commerce/ui/shadcn/tabs'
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
import EditorTree from './editor-tree'

type EditorBodyProps = {
  initial: CartDrawerConfig
  live: boolean
  /** Version A, or the A/B test's Version B (`?version=b`). */
  version: 'a' | 'b'
}

const HOME = '/apps/cart-upsell'

/** `?version=b` edits the A/B test's Version B; anything else Version A. */
const versionOf = (v: string | null): 'a' | 'b' => (v === 'b' ? 'b' : 'a')

/**
 * The cart editor (Essential's layout): the section tree with On/Off and drag on the left,
 * the selected section's Settings and the Design tab in the middle, the live drawer preview
 * (desktop or phone, with items or empty) on the right. Nothing reaches shoppers until Publish.
 */
export default function CartUpsellEditorPage() {
  // Hooks
  const copy = useCopy(cartUpsellContent)
  const params = useSearchParams()
  const state = useLoad(
    () => api.cartUpsell.state({ version: versionOf(params.get('version')) }),
    [params.get('version')],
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
      version={versionOf(params.get('version'))}
    />
  )
}

function EditorBody({ initial, live, version }: EditorBodyProps) {
  // Hooks
  const { editor: copy } = useCopy(cartUpsellContent)
  const [config, setConfig] = useState(initial)
  const [saved, setSaved] = useState(snapshot(initial))
  const [selected, setSelected] = useState<CartSectionKey>('rewards')
  const [isLive, setIsLive] = useState(live)
  const products = useLoad(() => api.cartUpsell.previewProducts({ ids: [] }))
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
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={version === 'b' ? `${copy.title} · B` : copy.title}
        back={{ label: copy.back, href: HOME }}
        actions={
          <EditorActions
            config={config}
            dirty={dirty}
            live={isLive}
            version={version}
            onSaved={handleSaved}
          />
        }
      />
      <div className="grid gap-5 lg:grid-cols-[14rem_22rem_minmax(0,1fr)]">
        <aside className="rounded-xl border border-line bg-card p-3 lg:sticky lg:top-4 lg:self-start">
          <EditorTree
            sections={config.sections}
            selected={selected}
            onSelect={setSelected}
            onChange={(sections) => handleChange((c) => ({ ...c, sections }))}
          />
        </aside>
        <section className="min-w-0 rounded-xl border border-line bg-card p-4">
          <Tabs defaultValue="settings">
            <TabsList className="mb-4">
              <TabsTrigger value="settings">{copy.settingsTab}</TabsTrigger>
              <TabsTrigger value="design">{copy.designTab}</TabsTrigger>
            </TabsList>
            <TabsContent value="settings">
              <h2 className="mb-3 text-body-strong">{copy.sections[selected]}</h2>
              <EditorPanel
                section={selected}
                config={config}
                onChange={handleChange}
                tab="settings"
              />
            </TabsContent>
            <TabsContent value="design">
              <EditorPanel
                section={selected}
                config={config}
                onChange={handleChange}
                tab="design"
              />
            </TabsContent>
          </Tabs>
        </section>
        <section className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <EditorPreview
            config={config}
            products={products.data ?? []}
            picked={picked.data ?? []}
          />
        </section>
      </div>
    </div>
  )
}
