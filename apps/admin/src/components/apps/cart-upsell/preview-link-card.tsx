'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type PreviewLinkCardProps = {
  /** Version B exists: offer its preview too. */
  hasB: boolean
}

/**
 * The sandbox preview: a signed link, good for a day, that shows the saved draft drawer on the
 * store to whoever opens it, without publishing. Says to Save first, since it shows the saved
 * draft.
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
    <DataCard title={copy.title}>
      <div className="flex flex-col gap-3">
        <p className="text-body text-muted-foreground">{copy.body}</p>
        <p className="text-caption text-muted-foreground">{copy.saveFirst}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => handleMake('a')}>
            {copy.make}
          </Button>
          {hasB ? (
            <Button variant="outline" disabled={busy} onClick={() => handleMake('b')}>
              {copy.makeB}
            </Button>
          ) : null}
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
              {copy.expires(format.dateTime(link.expiresAt))}
            </p>
          </div>
        ) : null}
      </div>
    </DataCard>
  )
}
