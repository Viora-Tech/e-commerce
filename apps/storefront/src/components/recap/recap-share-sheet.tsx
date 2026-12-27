'use client'

import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import type { RecapContent } from '@/data/recap'
import { RECAP_MUTED, RECAP_PILL_BASE } from '@/lib/recap-classes'
import { SHARE_STAT_MAX, type ShareStatKey, shareStatOptions } from '@/lib/recap-share-stats'
import type { RecapView } from '@/lib/recap-view'
import RecapStatPicker from './recap-stat-picker'

type RecapShareSheetProps = {
  open: boolean
  onClose: () => void
  copy: RecapContent
  view: RecapView
}

type Format = 'story' | 'square'

const BUTTON = `${RECAP_PILL_BASE} min-h-11 px-2 text-[0.8125rem]`

/**
 * The share sheet (Figma 8 "06 Share"): the card, three stats picked for it, then Instagram,
 * WhatsApp or Download, and the shop's recap link. The picture comes from `/recap/<token>/card`
 * with the chosen format, name and stats; the private link itself is never shared.
 */
export default function RecapShareSheet({ open, onClose, copy, view }: RecapShareSheetProps) {
  // Hooks
  const [format, setFormat] = useState<Format>('story')
  const [showName, setShowName] = useState(view.shareFirstName)
  const [stats, setStats] = useState<ShareStatKey[]>(() =>
    shareStatOptions(view.story, copy)
      .slice(0, SHARE_STAT_MAX)
      .map((o) => o.key),
  )
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  // Helpers
  const picture = async (): Promise<{ blob: Blob; file: File }> => {
    const blob = await (await fetch(src)).blob()
    return { blob, file: new File([blob], s.fileName(year), { type: 'image/png' }) }
  }
  const save = (blob: Blob) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = s.fileName(year)
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    setNote(null)
    try {
      await task()
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setNote(s.failed)
    } finally {
      setBusy(false)
    }
  }

  // Event handlers
  const handleShare = () =>
    run(async () => {
      const { blob, file } = await picture()
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: s.shareText(view.storeName), url: recapLink })
      } else save(blob)
    })
  const handleDownload = () => run(async () => save((await picture()).blob))
  const handleWhatsApp = () => {
    const text = `${s.shareText(view.storeName)} ${recapLink}`
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
  }
  const handleCopyLink = async () => {
    await navigator.clipboard?.writeText(recapLink).catch(() => undefined)
    setNote(s.copied)
  }

  // Early returns
  if (!open) return null

  // Render logic
  const options = shareStatOptions(view.story, copy)
  const s = copy.share
  const year = view.story.year
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const recapLink = `${origin}/recap`
  const host =
    typeof window === 'undefined' ? '' : `${window.location.host.replace(/^www\./, '')}/recap`
  const src =
    typeof window === 'undefined'
      ? ''
      : `${window.location.pathname.replace(/\/$/, '')}/card?format=${format}&name=${showName ? 1 : 0}&stats=${stats.join(',')}`

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={s.title}
      data-recap-stay
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 lg:items-center"
    >
      <div className="max-h-dvh w-full max-w-[26rem] overflow-y-auto overscroll-contain rounded-t-[1rem] border border-recap-line bg-recap-ink px-6 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] lg:rounded-[1rem]">
        <div className="flex items-center justify-between">
          <h2 className="font-recap-body text-[1.25rem] font-semibold tracking-[-0.02em]">
            {s.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={s.close}
            className="-mr-3 grid size-11 place-items-center text-recap-text focus-visible:outline-2 focus-visible:outline-recap-lilac"
          >
            <svg
              viewBox="0 0 20 20"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              aria-hidden
            >
              <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="mt-3 flex justify-center">
          {/* biome-ignore lint/performance/noImgElement: a PNG drawn on request for this customer; nothing to optimise. */}
          <img
            key={src}
            src={src}
            alt={s.making}
            className={`rounded-[0.75rem] border border-recap-line bg-recap-panel object-contain ${format === 'story' ? 'aspect-[9/16] h-[15rem]' : 'aspect-square h-[11rem]'}`}
          />
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <fieldset className="flex gap-1 rounded-full border-0 bg-recap-panel p-1">
            <legend className="sr-only">{s.title}</legend>
            {(['story', 'square'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={format === f}
                onClick={() => setFormat(f)}
                className={`min-h-9 rounded-full px-3 font-recap-body text-[0.75rem] font-medium focus-visible:outline-2 focus-visible:outline-recap-lilac ${format === f ? 'bg-white text-recap-ink' : 'text-recap-muted'}`}
              >
                {f === 'story' ? s.story : s.square}
              </button>
            ))}
          </fieldset>
          {view.shareFirstName ? (
            <label
              htmlFor="recap-share-name"
              className="flex items-center gap-2 font-recap-body text-[0.75rem] text-recap-body"
            >
              {s.firstName}
              <Switch id="recap-share-name" checked={showName} onCheckedChange={setShowName} />
            </label>
          ) : null}
        </div>
        <RecapStatPicker options={options} chosen={stats} onChange={setStats} copy={copy} />
        <div className="mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handleShare}
            disabled={busy}
            className={`${BUTTON} bg-recap-panel text-recap-text`}
          >
            {s.instagram}
          </button>
          <button
            type="button"
            onClick={handleWhatsApp}
            className={`${BUTTON} bg-recap-panel text-recap-text`}
          >
            {s.whatsapp}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={busy}
            className={`${BUTTON} bg-white text-recap-ink`}
          >
            {busy ? s.making : s.download}
          </button>
        </div>
        <button
          type="button"
          onClick={handleCopyLink}
          className={`${RECAP_MUTED} mx-auto mt-2 flex min-h-11 items-center px-3 focus-visible:outline-2 focus-visible:outline-recap-lilac`}
        >
          {s.copyLink(host)}
        </button>
        <p aria-live="polite" className={`${RECAP_MUTED} min-h-[1rem] text-center`}>
          {note}
        </p>
      </div>
    </div>
  )
}
