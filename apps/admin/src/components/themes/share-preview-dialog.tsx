'use client'

import { Copy, ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Input } from '@commerce/ui/shadcn/input'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { toDataURL } from 'qrcode'
import { toast } from 'sonner'
import DialogContent from '@/components/layout/dialog-content'
import DialogHeader from '@/components/layout/dialog-header'
import { themeShareContent } from '@/data/themes-page'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { displayThemeName } from '@/lib/customize-theme-name'
import { previewUrl } from './theme-types'

type SharePreviewDialogProps = {
  theme: { id: string; name: string }
  /** The storefront's address. */
  origin: string
  /** The store page the link opens: the one on the editor's canvas, else the home page. */
  path?: string | undefined
  onClose: () => void
}

/** Two CSS pixels per dot at the size shown; the quiet zone is the box's own padding. */
const QR = { width: 320, margin: 1, errorCorrectionLevel: 'M' } as const

/**
 * Share a preview of a draft theme (Figma "Editor sidebars · Shopify copy", frame 74): the
 * preview link in a read-only box with Copy, and a QR code to open it on a phone. The link is
 * made as the dialog opens, so it has its whole 14 days (`THEME_SHARE_TTL_SECONDS`); it shows
 * this one theme and nothing else, and never opens the editor.
 */
export default function SharePreviewDialog({
  theme,
  origin,
  path = '/',
  onClose,
}: SharePreviewDialogProps) {
  // Hooks
  const copy = useCopy(themeShareContent)
  const { data, failed, retry } = useLoad(async () => {
    const { token } = await api.themes.shareToken({ id: theme.id })
    const url = previewUrl(origin, token, path)
    return { url, qr: await toDataURL(url, QR) }
  }, [theme.id, origin, path])

  // Event handlers
  const handleCopy = async () => {
    if (!data) return
    try {
      await navigator.clipboard.writeText(data.url)
      toast.success(copy.copied)
    } catch {
      toast.error(copy.copyFailed)
    }
  }

  // Render logic
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[28rem]">
        <DialogHeader>
          <DialogTitle>{copy.title(displayThemeName(theme.name))}</DialogTitle>
        </DialogHeader>
        {failed ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-body text-muted-foreground">{copy.failed}</p>
            <Button variant="outline" size="sm" onClick={retry}>
              {copy.retry}
            </Button>
          </div>
        ) : (
          <div className="flex items-start gap-4">
            {/* White in both modes: a phone's camera needs dark dots on a light ground. */}
            <div className="size-24 shrink-0 overflow-hidden rounded-lg border border-border bg-white p-1">
              {data ? (
                // biome-ignore lint/performance/noImgElement: a data URL made in the browser, nothing to optimise.
                <img src={data.qr} alt={copy.qr} className="size-full" />
              ) : (
                <Skeleton className="size-full" />
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex items-center gap-1.5">
                <Input
                  readOnly
                  value={data?.url ?? ''}
                  aria-label={copy.link}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 bg-muted/50 text-caption"
                />
                <Button variant="outline" disabled={!data} onClick={() => void handleCopy()}>
                  <Copy aria-hidden />
                  {copy.copy}
                </Button>
              </div>
              <p className="text-caption text-muted-foreground">{copy.help}</p>
              {data ? (
                <a
                  href={data.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex w-fit items-center gap-1 rounded-sm text-caption font-medium text-foreground underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {copy.open}
                  <ExternalLink aria-hidden className="size-3.5" />
                </a>
              ) : null}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
