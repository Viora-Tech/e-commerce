'use client'

import { PREFERENCE_LIMITS, type StorePreferences } from '@commerce/core/preferences'
import { RotateCcw, X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import Image from 'next/image'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import MediaPickDialog from '@/components/media/media-pick-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { CHROME_META } from '@/lib/customize-chrome'
import { FIELD_INPUT, FIELD_TEXTAREA } from '@/lib/customize-field-styles'
import FieldFrame from './field-frame'
import SettingsSegmented from './settings-segmented'

type HomePageSettingsProps = {
  /** The template's own name ("Home page"), shown as the page title. */
  title: string
  /** The store's web address, for the Google preview. */
  domain: string
}

type Section = 'seo' | 'password'

/** A field label with something on its right (the SEO fields' character count). */
const LABEL = 'min-w-0 flex-1 text-caption leading-[1.1875rem] font-normal text-foreground'

/**
 * Page settings for the home page (Figma 381:7853): its title and address (fixed for the home
 * page), the search engine listing with a Google preview, the social image, and visibility
 * (Published, or the store password). These are the store's Online store › Preferences, saved
 * from here with their own Save, apart from the theme's.
 */
export default function HomePageSettings({ title, domain }: HomePageSettingsProps) {
  // Hooks
  const copy = useCopy(customizeContent.pageSettings)
  const [saved, setSaved] = useState<StorePreferences | null>(null)
  const [form, setForm] = useState<StorePreferences | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load on Try again.
  useEffect(() => {
    let live = true
    setFailed(false)
    api.store.getPreferences().then(
      (prefs) => {
        if (!live) return
        setSaved(prefs)
        setForm(prefs)
      },
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [attempt])

  // Helpers
  const patch = <K extends Section>(key: K, part: Partial<StorePreferences[K]>) =>
    setForm((f) => (f ? { ...f, [key]: { ...f[key], ...part } } : f))

  // Event handlers
  const handleSave = async () => {
    if (!form) return
    setBusy(true)
    try {
      const next = await api.store.updatePreferences(form)
      setSaved(next)
      setForm(next)
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }
  const handlePick = (media: { id: string; url: string } | null) => {
    setPicking(false)
    if (media) patch('seo', { image: { mediaId: media.id, url: media.url } })
  }

  // Early returns
  if (failed) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-caption font-normal text-muted-foreground">{copy.loadFailed}</p>
        <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          <RotateCcw aria-hidden="true" />
          {copy.retry}
        </Button>
      </div>
    )
  }
  if (!form || !saved) {
    return (
      <div aria-busy className="flex flex-col gap-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 rounded-[0.625rem]" />
        ))}
      </div>
    )
  }

  // Render logic
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)
  const shortPassword =
    form.password.enabled && form.password.password.trim().length < PREFERENCE_LIMITS.passwordMin
  const image = form.seo.image

  return (
    <>
      <FieldFrame label={copy.title} htmlFor="page-title">
        <Input id="page-title" value={title} readOnly className={FIELD_INPUT} />
      </FieldFrame>
      <FieldFrame label={copy.handle} htmlFor="page-handle">
        {/* The home page's address is the store's own: its domain as a grey prefix, then "/". */}
        <div className="flex h-10 items-center rounded-[0.625rem] border border-input px-3 text-sm focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <span className="shrink-0 text-muted-foreground">{domain}</span>
          <Input
            id="page-handle"
            value="/"
            readOnly
            className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
        </div>
      </FieldFrame>
      <p className="pt-1 text-caption leading-[1.1875rem] font-semibold text-foreground">
        {copy.listing}
      </p>
      {/* Frame 26: the Google preview first, then the fields that make it. */}
      <figure
        aria-label={copy.previewLabel}
        className="-mt-2 flex flex-col gap-0.5 rounded-[0.625rem] border border-border bg-muted/60 p-3"
      >
        <span className="truncate text-xs leading-[1.0625rem] text-success">{`https://${domain}`}</span>
        <span className="text-sm leading-5 font-medium text-link">{form.seo.title || title}</span>
        {form.seo.description ? (
          <span className="line-clamp-2 text-xs leading-[1.0625rem] text-muted-foreground">
            {form.seo.description}
          </span>
        ) : null}
      </figure>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <label htmlFor="page-seo-title" className={LABEL}>
            {copy.seoTitle}
          </label>
          <span className={CHROME_META}>
            {copy.used(form.seo.title.length, PREFERENCE_LIMITS.seoTitle)}
          </span>
        </div>
        <Input
          id="page-seo-title"
          value={form.seo.title}
          maxLength={PREFERENCE_LIMITS.seoTitle}
          onChange={(e) => patch('seo', { title: e.target.value })}
          className={FIELD_INPUT}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <label htmlFor="page-seo-description" className={LABEL}>
            {copy.seoDescription}
          </label>
          <span className={CHROME_META}>
            {copy.used(form.seo.description.length, PREFERENCE_LIMITS.seoDescription)}
          </span>
        </div>
        <Textarea
          id="page-seo-description"
          value={form.seo.description}
          maxLength={PREFERENCE_LIMITS.seoDescription}
          onChange={(e) => patch('seo', { description: e.target.value })}
          className={FIELD_TEXTAREA}
        />
      </div>
      <p className={LABEL}>{copy.socialImage}</p>
      <div className="-mt-2 flex items-center gap-2.5">
        <span className="relative h-[3.125rem] w-24 shrink-0 overflow-hidden rounded-lg border border-border bg-muted">
          {image ? (
            <Image src={image.url} alt="" fill sizes="6rem" className="object-cover" />
          ) : null}
        </span>
        {image ? (
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => patch('seo', { image: null })}
            aria-label={copy.removeImage}
            title={copy.removeImage}
            className="text-muted-foreground"
          >
            <X aria-hidden />
          </Button>
        ) : null}
        <Button variant="outline" onClick={() => setPicking(true)}>
          {image ? copy.change : copy.choose}
        </Button>
      </div>
      <SettingsSegmented
        label={copy.visibility}
        value={form.password.enabled ? 'password' : 'published'}
        options={[
          { value: 'published' as const, label: copy.visibilities.published },
          { value: 'password' as const, label: copy.visibilities.password },
        ]}
        onChange={(v) => patch('password', { enabled: v === 'password' })}
      />
      {form.password.enabled ? (
        <FieldFrame label={copy.password} htmlFor="page-password">
          <Input
            id="page-password"
            value={form.password.password}
            maxLength={PREFERENCE_LIMITS.password}
            onChange={(e) => patch('password', { password: e.target.value })}
            aria-invalid={shortPassword || undefined}
            aria-describedby="page-password-help"
            className={FIELD_INPUT}
          />
          <p
            id="page-password-help"
            className={cn(
              'text-xs leading-[1.0625rem]',
              shortPassword ? 'text-danger' : 'text-muted-foreground',
            )}
          >
            {shortPassword ? copy.passwordShort(PREFERENCE_LIMITS.passwordMin) : copy.passwordHelp}
          </p>
        </FieldFrame>
      ) : null}
      {/* Frame 26: Save and Discard pinned at the foot, live only once something changed. */}
      <div className="sticky bottom-0 -mx-4 flex items-center justify-end gap-2 border-t border-border bg-muted px-4 py-3">
        <Button variant="outline" onClick={() => setForm(saved)} disabled={busy || !dirty}>
          {copy.discard}
        </Button>
        <Button loading={busy} onClick={handleSave} disabled={busy || !dirty || shortPassword}>
          {copy.save}
        </Button>
      </div>
      <MediaPickDialog
        open={picking}
        title={copy.pickImage}
        empty={copy.noImages}
        onClose={() => setPicking(false)}
        onPick={handlePick}
      />
    </>
  )
}
