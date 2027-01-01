'use client'

import { ImagePlus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import PillTabs from '@/components/layout/pill-tabs'
import MediaPickDialog from '@/components/media/media-pick-dialog'
import ResourcePickDialog, { type PickTab } from '@/components/pickers/resource-pick-dialog'
import SettingsCard from '@/components/settings/settings-card'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatPaise } from '@/lib/money'
import type { ComposerDraft } from './composer-state'
import PostThumb from './post-thumb'
import ProductPicturePicker from './product-picture-picker'
import { COMPOSER_CARD } from './social-types'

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
  const locale = useLocale()
  const [picking, setPicking] = useState(false)
  const [uploading, setUploading] = useState(false)

  // Event handlers
  /** The picked product with its price and pictures; its first picture goes out by default. */
  const handlePicked = async (id: string | undefined, title: string, imageUrl: string | null) => {
    setPicking(false)
    if (!id) {
      onChange({ product: null, productMedia: [] })
      return
    }
    onChange({ product: { id, title, imageUrl }, productMedia: [] })
    try {
      const p = await api.products.get({ id })
      const images = (p?.images ?? [])
        .filter((m) => !m.contentType?.startsWith('video/'))
        .map((m) => ({ id: m.id, url: m.url }))
      onChange({
        product: {
          id,
          title,
          imageUrl,
          pricePaise: p?.variants[0]?.pricePaise ?? null,
          images,
          tags: p?.tags ?? [],
        },
        productMedia: images.slice(0, 1),
      })
    } catch (err) {
      toast.error(errorText(err, c.failed))
    }
  }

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
      <SettingsCard title={c.content} className={COMPOSER_CARD} bodyClassName="gap-4">
        <div className="flex items-center gap-3">
          <PostThumb url={draft.product?.imageUrl ?? draft.media[0]?.url ?? null} />
          <span className="text-body text-foreground">{draft.product?.title ?? ''}</span>
        </div>
        <p className="text-caption text-muted-foreground">{c.mediaLocked}</p>
      </SettingsCard>
    )
  }

  // Render logic
  const product = draft.product
  return (
    <SettingsCard
      title={c.content}
      description={c.contentHelp}
      className={COMPOSER_CARD}
      bodyClassName="gap-4"
    >
      <PillTabs
        variant="segmented"
        label={c.content}
        tabs={[
          { value: 'product' as const, label: c.fromProduct },
          { value: 'upload' as const, label: c.fromUpload },
        ]}
        value={draft.source}
        onChange={(source) => onChange({ source })}
        className="self-start"
      />
      {draft.source === 'product' ? (
        product ? (
          <>
            <div className="flex items-center gap-3">
              <PostThumb url={draft.productMedia[0]?.url ?? product.imageUrl} className="size-10" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body font-medium text-foreground">
                  {product.title}
                </span>
                {product.pricePaise != null ? (
                  <span className="text-caption text-muted-foreground tabular-nums">
                    {formatPaise(product.pricePaise, locale)}
                  </span>
                ) : null}
              </div>
              <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
                {c.changeProduct}
              </Button>
            </div>
            {product.images ? (
              <ProductPicturePicker
                images={product.images}
                value={draft.productMedia}
                onChange={(productMedia) => onChange({ productMedia })}
              />
            ) : null}
          </>
        ) : (
          <Button variant="outline" className="self-start" onClick={() => setPicking(true)}>
            {c.pickProduct}
          </Button>
        )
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
      <ResourcePickDialog
        open={picking}
        single
        title={c.pickProduct}
        tabs={tabs}
        selected={{ tab: 'products', ids: product ? [product.id] : [] }}
        onClose={() => setPicking(false)}
        onDone={(r) => {
          const item = r.items[0]
          void handlePicked(item?.id, item?.title ?? '', item?.imageUrl ?? null)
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
