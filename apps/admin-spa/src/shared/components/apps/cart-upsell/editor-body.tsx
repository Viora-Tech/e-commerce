'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { type CSSProperties, useState } from 'react'
import { toast } from 'sonner'
import { cartUpsellEditorContent } from '@/data/cart-upsell-editor'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import EditorActions from './editor-actions'
import EditorBar from './editor-bar'
import EditorDrawerPane from './editor-drawer-pane'
import EditorPanel from './editor-panel'
import { type ConfigPatch, snapshot } from './editor-state'
import EditorTree, { type EditorPick } from './editor-tree'
import RenameCartDialog from './rename-cart-dialog'

type EditorBodyProps = {
  initial: CartDrawerConfig
  /** What shoppers see now, or null before the first publish. */
  liveConfig: CartDrawerConfig | null
  /** Version A, or the A/B test's Version B. */
  version: 'a' | 'b'
  cartId: string | null
  role: 'a' | 'b' | null
  name: string
  /** The module to open first (`?section=`), from the home's Setup guide. */
  start: EditorPick
  onRenamed: () => void
}

/** A column that scrolls by itself on wide screens. */
const COLUMN = 'min-w-0 lg:min-h-0 lg:overflow-y-auto'

/**
 * Upcart's editor: the top bar (back, cart switcher, rename, Show items in cart, Preview in
 * store, status, Save draft, Publish); then the Cart version select over the module list, the
 * module's page in the middle, and the drawer at full height against the right edge. Each
 * column scrolls by itself; nothing reaches shoppers until Publish.
 */
export default function EditorBody({
  initial,
  liveConfig,
  version,
  cartId,
  role,
  name,
  start,
  onRenamed,
}: EditorBodyProps) {
  // Hooks
  const copy = useCopy(cartUpsellEditorContent)
  const [config, setConfig] = useState(initial)
  const [saved, setSaved] = useState(snapshot(initial))
  const [selected, setSelected] = useState<EditorPick>(start)
  const [isLive, setIsLive] = useState(liveConfig !== null)
  const [filled, setFilled] = useState(true)
  const [source, setSource] = useState<'draft' | 'live'>('draft')
  const [renaming, setRenaming] = useState(false)
  const [busy, setBusy] = useState(false)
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
    setSource('draft')
    if (published) setIsLive(true)
  }

  const handleSource = (value: string) => {
    if (value === 'live' && liveConfig) {
      setConfig(liveConfig)
      setSource('live')
    } else {
      setConfig(initial)
      setSource('draft')
    }
  }

  const handleRename = async (next: string) => {
    if (!cartId) return
    setBusy(true)
    try {
      await api.cartUpsell.renameCart({ id: cartId, name: next })
      setRenaming(false)
      onRenamed()
    } catch (err) {
      toast.error(errorText(err, copy.bar.renameFailed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const dirty = snapshot(config) !== saved
  // `data-page-fill`: from md the admin panel's boxes give this page the window's height
  // (lib/page-fill), so the page never scrolls and each column scrolls inside itself.
  return (
    <div data-page-fill className="flex flex-col gap-3 md:min-h-0 md:flex-1">
      <EditorBar
        cartId={cartId}
        name={name}
        showItems={filled}
        onShowItems={setFilled}
        onRename={() => setRenaming(true)}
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
      <div
        className="grid gap-4 md:min-h-0 md:flex-1 md:overflow-y-auto lg:grid-cols-[15rem_minmax(0,1fr)_var(--cu-pane)] lg:gap-0 lg:overflow-visible"
        style={{ '--cu-pane': `${config.settings.widthRem}rem` } as CSSProperties}
      >
        <aside className={`${COLUMN} flex flex-col gap-3 lg:pr-3`}>
          <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-card p-3">
            <label htmlFor="cu-version" className="text-caption font-medium">
              {copy.version.label}
            </label>
            <Select value={source} onValueChange={(v) => v !== null && handleSource(v)}>
              <SelectTrigger id="cu-version">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">{copy.version.draft}</SelectItem>
                <SelectItem value="live" disabled={!liveConfig}>
                  {liveConfig ? copy.version.live : copy.version.noLive}
                </SelectItem>
              </SelectContent>
            </Select>
            {source === 'live' ? (
              <p className="text-caption text-muted-foreground">{copy.version.liveHelp}</p>
            ) : null}
          </div>
          <div className="rounded-xl border border-line bg-card p-2">
            <EditorTree
              sections={config.sections}
              selected={selected}
              onSelect={setSelected}
              onChange={(sections) => handleChange((c) => ({ ...c, sections }))}
            />
          </div>
        </aside>
        <section className={`${COLUMN} lg:px-3`}>
          <div className="rounded-xl border border-line bg-card p-4">
            <EditorPanel section={selected} config={config} onChange={handleChange} />
          </div>
        </section>
        <section className="flex min-w-0 flex-col max-lg:h-[44rem] lg:min-h-0">
          <EditorDrawerPane
            config={config}
            theme={theme.data ?? null}
            products={products.data ?? []}
            picked={picked.data ?? []}
            filled={filled}
          />
        </section>
      </div>
      {renaming ? (
        <RenameCartDialog
          open
          onOpenChange={(o) => !o && !busy && setRenaming(false)}
          initialName={name}
          busy={busy}
          onSave={handleRename}
        />
      ) : null}
    </div>
  )
}
