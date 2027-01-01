'use client'

import { Eye } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import IconBadge from '@/components/layout/icon-badge'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type PreviewLinkCardProps = {
  /** Version B exists: offer its preview too. */
  hasB: boolean
}

/**
 * The sandbox preview as one compact row: a signed link, good for a day, that shows the saved
 * draft drawer on the store to whoever opens it, without publishing. Once made, the link sits
 * under the row with Copy and Open, and a reminder that it shows the last saved draft.
 */
export default function PreviewLinkCard({ hasB }: PreviewLinkCardProps) {
  // Hooks
  const { preview: copy } = useCopy(cartUpsellExtrasContent)
  const format = useFormat()
  const [link, setLink] = useState<{ url: string; expiresAt: Date } | null>(null)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleMake = async (version: 'a' | 'b') => {
    setBusy(true)
    try {
      const r = await api.cartUpsell.previewLink({ version })
      setLink({ url: r.url, expiresAt: new Date(r.expiresAt) })
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleCopy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link.url)
      toast.success(copy.copied)
    } catch {
      toast.error(copy.failed)
    }
  }

  // Render logic
  return (
    <DataCard>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <IconBadge icon={Eye} tone={TILE.media} size="sm" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body-strong">{copy.title}</span>
            <span className="text-caption text-muted-foreground">{copy.body}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {hasB ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => handleMake('b')}>
                {copy.makeB}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => handleMake('a')}>
              {copy.make}
            </Button>
          </div>
        </div>
        {link ? (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <Input readOnly value={link.url} aria-label={copy.title} className="min-w-0 flex-1" />
              <Button variant="outline" onClick={handleCopy}>
                {copy.copy}
              </Button>
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href={link.url} target="_blank" rel="noopener noreferrer" />}
              >
                {copy.open}
              </Button>
            </div>
            <p className="text-caption text-muted-foreground">
              {copy.expires(format.dateTime(link.expiresAt))} · {copy.saveFirst}
            </p>
          </div>
        ) : null}
      </div>
    </DataCard>
  )
}
