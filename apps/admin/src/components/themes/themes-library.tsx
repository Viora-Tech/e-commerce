'use client'

import { siteConfig } from '@commerce/config/site'
import type { RolloutHold, WebPerformance } from '@commerce/core'
import type { ThemePackId, ThemePresetId } from '@commerce/core/theme'
import { Copy, Palette, Plus, Store } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import NameDialog from '@/components/fields/name-dialog'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import MarketsSection from '@/components/markets/markets-section'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import StoreAccessBanner from '@/components/online-store/store-access-banner'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import AddThemeDialog, { type ThemeStart } from './add-theme-dialog'
import CurrentThemeCard from './current-theme-card'
import PublishThemeDialog from './customize/publish-theme-dialog'
import DiscoverThemes from './discover-themes'
import ImportThemeMenu from './import-theme-menu'
import RolloutsPromoCard from './rollouts-promo-card'
import type { ThemeAction } from './theme-actions-menu'
import ThemeLibraryRow from './theme-library-row'
import ThemePacksCard from './theme-packs-card'
import type { ThemeItem } from './theme-types'
import ThemeVersionHistory from './theme-version-history'
import WebPerformanceStrip from './web-performance-strip'

type ThemesLibraryProps = {
  initial: ThemeItem[]
  origin: string
  canPublish: boolean
  /** Shows the "Section packs" card below the import callout: owners and administrators. */
  canManagePacks?: boolean
  /** The unended rollout that will publish each theme, by theme id ("In rollout: Diwali sale"). */
  holds?: Record<string, RolloutHold>
  /** The storefront asks for a password (Online store › Preferences). */
  passwordOn?: boolean
  /** Real shoppers' page speed; null when it could not be read. */
  performance?: WebPerformance | null
}

/** The storefront's address as the publish confirmation names it (`www.waimers.in`). */
function hostOf(origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

const THEMES_DOCS_URL = `${siteConfig.urls.docs}/merchant-guide/online-store/themes`

/** Live first, then the library by last saved, as the server orders them. */
function order(themes: ThemeItem[]): ThemeItem[] {
  return [...themes].sort((a, b) => {
    if (a.role !== b.role) return a.role === 'main' ? -1 : 1
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  })
}

function download(theme: ThemeItem): void {
  const body = JSON.stringify(
    { name: theme.name, preset: theme.preset, settings: theme.settings },
    null,
    2,
  )
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${theme.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'theme'}-settings.json`
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Online Store › Themes, as Shopify's Online Store page: the slim "Online Store" bar with Preview
 * store, the live theme, the Rollouts card, Draft themes (Import, New), Discover themes (our
 * presets and the Shopify zip import) and "Learn more about themes"; our web performance and
 * section packs follow at the bottom.
 */

export default function ThemesLibrary({
  initial,
  origin,
  canPublish,
  canManagePacks = false,
  holds = {},
  passwordOn = false,
  performance = null,
}: ThemesLibraryProps) {
  // Hooks
  const deleteCopy = useCopy(themesContent.deleteDialog)
  const [themes, setThemes] = useState(initial)
  /** What is running ('publish:<id>', 'duplicate:<id>', 'add'…), so only the pressed button spins. */
  const [pending, setPending] = useState<string | null>(null)
  /** The Add theme dialog, open on a preset or on "Start from scratch"; null when closed. */
  const [adding, setAdding] = useState<'preset' | 'blank' | null>(null)
  const presetCopy = useCopy(themesContent.presets)
  const copy = useCopy(themesContent.library)
  const renameCopy = useCopy(themesContent.renameDialog)
  const [renaming, setRenaming] = useState<ThemeItem | null>(null)
  const [deleting, setDeleting] = useState<ThemeItem | null>(null)
  const [versioning, setVersioning] = useState<ThemeItem | null>(null)
  /** The theme whose Publish was pressed: it goes live only after the confirmation, as in Customize. */
  const [confirming, setConfirming] = useState<ThemeItem | null>(null)

  // Helpers
  const run = async (key: string, work: () => Promise<void>) => {
    setPending(key)
    try {
      await work()
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : copy.failed)
    } finally {
      setPending(null)
    }
  }
  const upsert = (next: ThemeItem) =>
    setThemes((list) => order([next, ...list.filter((t) => t.id !== next.id)]))

  // Event handlers
  const handleAdd = ({ start, name }: { start: ThemeStart; name: string }) =>
    run('add', async () => {
      const created =
        start === 'blank'
          ? await api.themes.createBlank({ name })
          : start === 'blocks'
            ? await api.themes.createBlocks({ name })
            : await api.themes.create({ preset: start, name })
      upsert(created)
      setAdding(null)
      toast.success(copy.duplicated(created.name))
    })

  /** Discover themes › Add: the preset lands in Draft themes under its own name. */
  const handleAddPreset = (preset: ThemePresetId) =>
    run(`preset:${preset}`, async () => {
      const created = await api.themes.create({ preset, name: presetCopy.items[preset].label })
      upsert(created)
      toast.success(copy.duplicated(created.name))
    })

  const handlePacks = (themeId: string, packs: ThemePackId[]) =>
    setThemes((list) => list.map((t) => (t.id === themeId ? { ...t, packs } : t)))

  const handleRename = (id: string, name: string) =>
    run('rename', async () => {
      upsert(await api.themes.rename({ id, name }))
      setRenaming(null)
      toast.success(copy.renamed)
    })

  const handlePublish = (theme: ThemeItem) =>
    run(`publish:${theme.id}`, async () => {
      const live = await api.themes.publish({ id: theme.id })
      setThemes((list) =>
        order(list.map((t) => (t.id === live.id ? live : { ...t, role: 'unpublished' as const }))),
      )
      toast.success(copy.published(live.name))
    })

  /** A version became the theme's drafts: refresh so its "Unsaved changes" chip shows. */
  const handleRestored = () => {
    api.themes.list().then(
      (next) => setThemes(order(next)),
      () => undefined,
    )
  }

  const handleDelete = (id: string) =>
    run('delete', async () => {
      await api.themes.delete({ id })
      setThemes((list) => list.filter((t) => t.id !== id))
      setDeleting(null)
      toast.success(copy.deleted)
    })

  /* The dialog stays open and spins until the theme is gone; a failure leaves it open. */
  const handleConfirmDelete = () => (deleting ? handleDelete(deleting.id) : undefined)

  const handleAction = (theme: ThemeItem, action: ThemeAction) => {
    if (action === 'rename') setRenaming(theme)
    else if (action === 'delete') setDeleting(theme)
    else if (action === 'download') download(theme)
    else if (action === 'versions') setVersioning(theme)
    else
      run(`duplicate:${theme.id}`, async () => {
        const copied = await api.themes.duplicate({ id: theme.id })
        upsert(copied)
        toast.success(copy.duplicated(copied.name))
      })
  }

  const handleConfirmPublish = async () => {
    if (confirming) await handlePublish(confirming)
  }

  // Render logic
  const live = themes.find((t) => t.role === 'main')
  const library = themes.filter((t) => t.role !== 'main')
  const busy = pending !== null
  const addingPreset = pending?.startsWith('preset:')
    ? (pending.slice('preset:'.length) as ThemePresetId)
    : null

  return (
    <PageBody>
      <MarketsTopBar
        section={{ label: copy.section, href: routes.onlineStore.themes(), icon: Store }}
        actions={
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<a href={origin} target="_blank" rel="noreferrer" />}
          >
            {copy.previewStore}
          </Button>
        }
      />
      <div className="mx-auto flex w-full max-w-[60.5rem] flex-col gap-10">
        {passwordOn ? <StoreAccessBanner /> : null}
        {/* Speed stats sit at the top, above the live theme, as in Shopify (owner, 1 Dec 2026). */}
        {performance ? <WebPerformanceStrip data={performance} /> : null}
        {live ? (
          <CurrentThemeCard
            theme={live}
            origin={origin}
            busy={busy}
            onAction={(action) => handleAction(live, action)}
          />
        ) : null}
        <RolloutsPromoCard />
        <MarketsSection
          title={copy.draftHeading}
          action={
            <div className="flex items-center gap-2">
              <ImportThemeMenu disabled={busy} />
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => setAdding('preset')}
              >
                <Plus aria-hidden="true" />
                {copy.newTheme}
              </Button>
            </div>
          }
        >
          {library.length === 0 ? (
            <EmptyState
              icon={Palette}
              heading={copy.emptyTitle}
              body={copy.emptyBody}
              action={
                live ? (
                  <Button
                    variant="outline"
                    disabled={busy}
                    loading={pending === `duplicate:${live.id}`}
                    onClick={() => handleAction(live, 'duplicate')}
                  >
                    <Copy aria-hidden="true" />
                    {copy.duplicateCurrent}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul>
              {library.map((t) => (
                <ThemeLibraryRow
                  key={t.id}
                  theme={t}
                  origin={origin}
                  hold={holds[t.id]}
                  busy={busy}
                  publishing={pending === `publish:${t.id}`}
                  canPublish={canPublish}
                  onPublish={() => setConfirming(t)}
                  onAction={(action) => handleAction(t, action)}
                />
              ))}
            </ul>
          )}
        </MarketsSection>
        <MarketsSection
          title={copy.discoverHeading}
          card={false}
          action={
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href={routes.onlineStore.themeImportNew()} />}
            >
              {copy.importAction}
            </Button>
          }
        >
          <DiscoverThemes busy={busy} adding={addingPreset} onAdd={handleAddPreset} />
        </MarketsSection>
        <p className="text-center text-body text-ink-strong">
          {copy.learnMoreAbout}{' '}
          <a
            href={THEMES_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2 hover:no-underline"
          >
            {copy.learnMoreThemes}
          </a>
        </p>
        {canManagePacks ? <ThemePacksCard themes={themes} onSaved={handlePacks} /> : null}
      </div>
      <AddThemeDialog
        // Remounted per opening, so "Start from scratch" opens with the blank choice picked.
        key={adding ?? 'closed'}
        open={adding !== null}
        busy={pending === 'add'}
        initialStart={adding === 'blank' ? 'blank' : undefined}
        onOpenChange={(open) => !open && setAdding(null)}
        onAdd={handleAdd}
      />
      {renaming ? (
        <NameDialog
          key={renaming.id}
          title={renameCopy.title}
          label={renameCopy.name}
          submitLabel={renameCopy.confirm}
          cancelLabel={renameCopy.cancel}
          initialName={renaming.name}
          maxLength={50}
          isValid={(name) => name !== renaming.name}
          busy={pending === 'rename'}
          onCancel={() => setRenaming(null)}
          onSubmit={(name) => handleRename(renaming.id, name)}
        />
      ) : null}
      {versioning ? (
        <ThemeVersionHistory
          key={versioning.id}
          open
          theme={versioning}
          origin={origin}
          where="library"
          hasDraft={versioning.hasDraft}
          onOpenChange={(next) => !next && setVersioning(null)}
          onRestored={handleRestored}
        />
      ) : null}
      <PublishThemeDialog
        open={confirming !== null}
        name={confirming?.name ?? ''}
        liveName={live?.name ?? null}
        domain={hostOf(origin)}
        dirty={false}
        onOpenChange={(open) => !open && setConfirming(null)}
        onConfirm={handleConfirmPublish}
      />
      <ConfirmDialog
        tone="destructive"
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleteCopy.title(deleting?.name ?? '')}
        body={deleteCopy.body}
        confirmLabel={deleteCopy.confirm}
        cancelLabel={deleteCopy.cancel}
        busy={pending === 'delete'}
        onConfirm={handleConfirmDelete}
      />
    </PageBody>
  )
}
