'use client'

import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import type { RecapContent } from '@/data/recap'

type RecapShareSheetProps = {
  open: boolean
  onClose: () => void
  copy: RecapContent
  year: number
  storeName: string
  /** The shop allows the first name on cards; the switch starts on when it does. */
  nameAllowed: boolean
}

type Format = 'story' | 'square'

/**
 * The share sheet (Figma 1457:638): pick Story or Square, choose whether the first name shows,
 * then share the picture through the phone's share menu or save it. The picture comes from
 * `/recap/<token>/card`; the store's address is shared, never this private link.
 */
export default function RecapShareSheet({
  open,
  onClose,
  copy,
  year,
  storeName,
  nameAllowed,
}: RecapShareSheetProps) {
  // Hooks
  const [format, setFormat] = useState<Format>('story')
  const [showName, setShowName] = useState(nameAllowed)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  // Event handlers
  const handleShare = async () => {
    setBusy(true)
    setNote(null)
    try {
      const blob = await (await fetch(src)).blob()
      const file = new File([blob], s.fileName(year), { type: 'image/png' })
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: s.shareText(storeName), url: storeUrl })
      } else {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = s.fileName(year)
        a.click()
        URL.revokeObjectURL(a.href)
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setNote(s.failed)
    } finally {
      setBusy(false)
    }
  }
  const handleCopyLink = async () => {
    await navigator.clipboard?.writeText(storeUrl).catch(() => undefined)
    setNote(s.copied)
  }

  // Early returns
  if (!open) return null

  // Render logic
  const s = copy.share
  const src =
    typeof window === 'undefined'
      ? ''
      : `${window.location.pathname.replace(/\/$/, '')}/card?format=${format}&name=${showName ? 1 : 0}`
  const storeUrl = typeof window === 'undefined' ? '' : window.location.origin

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={s.title}
      data-recap-stay
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm lg:items-center"
    >
      <div className="w-full max-w-[26rem] rounded-t-[1.75rem] border border-white/10 bg-[#140c22] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] lg:rounded-[1.75rem]">
        <div className="flex items-center justify-between">
          <h2 className="font-recap-display text-[1.25rem] font-extrabold">{s.title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={s.close}
            className="grid size-9 place-items-center rounded-full bg-white/8 text-recap-text focus-visible:outline-2 focus-visible:outline-recap-gold"
          >
            ✕
          </button>
        </div>
        <fieldset className="mt-4 grid grid-cols-2 gap-1 rounded-full border-0 bg-white/6 p-1">
          <legend className="sr-only">{s.title}</legend>
          {(['story', 'square'] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={format === f}
              onClick={() => setFormat(f)}
              className={`rounded-full py-2 text-[0.875rem] font-semibold ${format === f ? 'bg-recap-gold text-recap-ink' : 'text-recap-text/80'}`}
            >
              {f === 'story' ? s.story : s.square}
            </button>
          ))}
        </fieldset>
        <div className="mt-4 flex justify-center">
          {/* biome-ignore lint/performance/noImgElement: a PNG drawn on request for this customer; nothing to optimise. */}
          <img
            key={src}
            src={src}
            alt={s.making}
            className={`rounded-[1rem] border border-white/10 bg-recap-night object-contain ${format === 'story' ? 'aspect-[9/16] h-[19rem]' : 'aspect-square h-[15rem]'}`}
          />
        </div>
        {nameAllowed ? (
          <label
            htmlFor="recap-share-name"
            className="mt-4 flex items-center justify-between gap-3 text-[0.9375rem] font-medium"
          >
            {s.firstName}
            <Switch id="recap-share-name" checked={showName} onCheckedChange={setShowName} />
          </label>
        ) : null}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleShare}
            disabled={busy}
            className="rounded-full bg-linear-to-b from-recap-gold-soft to-recap-gold py-3 text-[0.9375rem] font-bold text-recap-ink disabled:opacity-60"
          >
            {busy ? s.making : s.shareNow}
          </button>
          <button
            type="button"
            onClick={handleCopyLink}
            className="rounded-full border border-white/16 bg-white/5 py-3 text-[0.9375rem] font-semibold"
          >
            {s.copyLink}
          </button>
        </div>
        <p
          aria-live="polite"
          className="mt-3 min-h-[1.25rem] text-center text-[0.8125rem] text-recap-muted"
        >
          {note}
        </p>
      </div>
    </div>
  )
}
