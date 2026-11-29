'use client'

import { ImagePlus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { useState } from 'react'
import ChoiceCard from '@/components/layout/choice-card'
import MediaPickDialog from '@/components/media/media-pick-dialog'
import ResourcePickDialog, { type PickTab } from '@/components/pickers/resource-pick-dialog'
import SettingsCard from '@/components/settings/settings-card'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import type { ComposerDraft } from './composer-state'
import PostThumb from './post-thumb'

type ComposerContentCardProps = {
  draft: ComposerDraft
  onChange: (patch: Partial<ComposerDraft>) => void
  /** Editing a saved post: its pictures stay as they are. */
  locked: boolean
}

const PAGE = 30

/** "What to post": a live product with its pictures, or the merchant's own pictures and video. */
export default function ComposerContentCard({ draft, onChange, locked }: ComposerContentCardProps) {
  // Hooks
  const { composer: c } = useCopy(socialComposeContent)
  const [picking, setPicking] = useState(false)
  const [uploading, setUploading] = useState(false)

  // Helpers
  const tabs: PickTab[] = [
    {
      key: 'products',
      label: c.pickProduct,
      search: c.productSearch,
      empty: c.noProducts,
      load: async ({ page, search }) => {
        const r = await api.products.list({
          page,
          perPage: PAGE,
          search: search || undefined,
          status: 'active',
        })
        return {
          items: r.items.map((p) => ({ id: p.id, title: p.title, imageUrl: p.imageUrl })),
          total: r.total,
        }
      },
    },
  ]

  // Early returns
  if (locked) {
    return (
      <SettingsCard title={c.content}>
        <div className="flex items-center gap-3">
          <PostThumb url={draft.product?.imageUrl ?? draft.media[0]?.url ?? null} />
          <span className="text-body text-foreground">{draft.product?.title ?? ''}</span>
        </div>
        <p className="text-caption text-muted-foreground">{c.mediaLocked}</p>
      </SettingsCard>
    )
  }

  // Render logic
  return (
    <SettingsCard title={c.content} description={c.contentHelp}>
      <div className="grid gap-2 sm:grid-cols-2">
        <ChoiceCard
          layout="row"
          label={c.fromProduct}
          selected={draft.source === 'product'}
          onSelect={() => onChange({ source: 'product' })}
          showCheck
        />
        <ChoiceCard
          layout="row"
          label={c.fromUpload}
          selected={draft.source === 'upload'}
          onSelect={() => onChange({ source: 'upload' })}
          showCheck
        />
      </div>
      {draft.source === 'product' ? (
        <div className="flex flex-wrap items-center gap-3">
          {draft.product ? (
            <>
              <PostThumb url={draft.product.imageUrl} />
              <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">
                {draft.product.title}
              </span>
            </>
          ) : null}
          <Button variant="outline" onClick={() => setPicking(true)}>
            {draft.product ? c.changeProduct : c.pickProduct}
          </Button>
          {draft.product ? (
            <label
              htmlFor="social-pictures"
              className="flex items-center gap-2 text-body text-muted-foreground"
            >
              {c.pictures}
              <NativeSelect
                id="social-pictures"
                size="sm"
                value={String(draft.pictures)}
                onChange={(e) => onChange({ pictures: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5, 10].map((n) => (
                  <NativeSelectOption key={n} value={String(n)}>
                    {c.pictureCount(n)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {draft.media.length ? (
            <div className="flex flex-wrap gap-2">
              {draft.media.map((m) => (
                <PostThumb
                  key={m.id}
                  url={m.url}
                  video={m.contentType?.startsWith('video/') ?? false}
                  className="size-20"
                />
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => setUploading(true)}>
              <ImagePlus />
              {draft.media.length ? c.changeMedia : c.addMedia}
            </Button>
            <span className="text-caption text-muted-foreground">{c.mediaHelp}</span>
          </div>
        </div>
      )}
      {draft.source === 'product' && draft.pictures > 1 ? (
        <p className="text-caption text-muted-foreground">{c.picturesHelp}</p>
      ) : null}
      <ResourcePickDialog
        open={picking}
        single
        title={c.pickProduct}
        tabs={tabs}
        selected={{ tab: 'products', ids: draft.product ? [draft.product.id] : [] }}
        onClose={() => setPicking(false)}
        onDone={(r) => {
          const item = r.items[0]
          onChange({
            product: item
              ? { id: item.id, title: item.title, imageUrl: item.imageUrl ?? null }
              : null,
          })
          setPicking(false)
        }}
      />
      <MediaPickDialog
        open={uploading}
        multiple
        title={c.mediaPickTitle}
        description={c.mediaHelp}
        onClose={() => setUploading(false)}
        onPickMany={(media) => {
          onChange({ media: media.slice(0, 10) })
          setUploading(false)
        }}
      />
    </SettingsCard>
  )
}
