'use client'

import { THEME_FILE_MANIFEST } from '@commerce/core/theme-file'
import { CheckIcon, CircleAlert, Upload } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import { themeImportContent } from '@/data/theme-import'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import ImportSteps from './import-steps'

/** Same ceiling the API enforces (`themes.import.shopify`). */
const MAX_BYTES = 50 * 1024 * 1024

const sizeLabel = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** Our own zip ("Download theme file") starts with its manifest, so the first entry's name tells. */
async function isOurZip(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 30 + THEME_FILE_MANIFEST.length).arrayBuffer())
  return new TextDecoder().decode(head.slice(30)) === THEME_FILE_MANIFEST
}

/**
 * Online Store › Themes › Upload theme: the upload card, the licence tick and, for a Shopify zip,
 * the old store's address; then the working state while the zip is read; then the failed state with a way
 * to pick another file. The theme always lands as a new unpublished theme; the import report opens
 * next, or for a theme made here the list of what this store still lacks.
 */
export default function ImportThemeScreen() {
  // Hooks
  const { dialog: copy, screen } = useCopy(themeImportContent)
  const router = useRouter()
  const [file, setFile] = useState<File | null>(null)
  /** The chosen zip is from Download theme file, so nothing about Shopify is asked. */
  const [ours, setOurs] = useState(false)
  const [host, setHost] = useState('')
  const [owned, setOwned] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // Event handlers
  const handleFile = async (next: File | null) => {
    setError(null)
    if (!next) return setFile(null)
    if (!next.name.toLowerCase().endsWith('.zip')) {
      setFile(null)
      setError(copy.notZip)
      return
    }
    if (next.size > MAX_BYTES) {
      setFile(null)
      setError(copy.tooLarge)
      return
    }
    setOurs(await isOurZip(next))
    setFile(next)
  }

  const handleImport = async () => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const result = await api.themes.import.shopify({
        file,
        ...(host.trim() && !ours ? { shopifyHost: host.trim() } : {}),
      })
      const { id, name } = result.theme
      toast.success(result.report ? copy.done(name) : screen.uploaded(name))
      router.push(
        result.report ? routes.onlineStore.themeImport(id) : routes.onlineStore.themeUploaded(id),
      )
    } catch (err) {
      setError(errorText(err, copy.failed))
      setBusy(false)
    }
  }

  // Render logic
  const failed = error !== null && !busy
  const ready = Boolean(file) && owned && !busy
  const back = { label: screen.back, href: routes.onlineStore.themes() }

  if (busy) {
    return (
      <PageBody width="detail">
        <PageHeader
          title={ours ? screen.uploading : screen.workingTitle}
          summary={ours ? screen.uploadingBody : screen.workingSubtitle}
          back={back}
        />
        <Card inset={5} gap={4}>
          <p className="text-body font-semibold text-ink-strong">{screen.progress}</p>
          <div
            role="progressbar"
            aria-label={screen.progress}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full w-2/5 animate-pulse rounded-full bg-primary" />
          </div>
          {ours ? null : (
            <>
              <ImportSteps />
              <p className="text-body text-muted-foreground">{copy.importing}</p>
            </>
          )}
        </Card>
      </PageBody>
    )
  }

  return (
    <PageBody width="detail">
      <PageHeader
        title={screen.title}
        summary={failed ? screen.failedSubtitle : screen.subtitle}
        back={back}
      />
      {failed ? (
        <Alert
          tone="danger"
          action={
            <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
              {screen.chooseAnother}
            </Button>
          }
        >
          <CircleAlert aria-hidden />
          <AlertTitle className="text-body font-semibold text-ink-strong">
            {screen.failedTitle}
          </AlertTitle>
          <AlertDescription className="text-caption">{error}</AlertDescription>
        </Alert>
      ) : null}
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
      />
      <div
        className={cn(
          'surface-card flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 text-center',
          file || failed ? 'py-10' : 'py-16',
        )}
      >
        <span className="flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary">
          <Upload className="size-6" aria-hidden />
        </span>
        <p className="text-card-title text-ink-strong">{screen.drop}</p>
        <p className="max-w-lg text-body text-muted-foreground">{screen.dropBody}</p>
        <Button onClick={() => input.current?.click()}>
          <Upload aria-hidden />
          {file ? copy.change : copy.choose}
        </Button>
        <p className="text-caption text-muted-foreground">
          {file ? `${file.name}, ${sizeLabel(file.size)}` : screen.limits}
        </p>
      </div>
      {file ? (
        <Card inset={5} gap={5}>
          <p className="text-body text-muted-foreground">{ours ? screen.ours : copy.howTo}</p>
          {ours ? null : (
            <Field>
              <FieldLabel htmlFor="shopify-host">{copy.host}</FieldLabel>
              <Input
                id="shopify-host"
                size="lg"
                value={host}
                maxLength={200}
                placeholder={copy.hostPlaceholder}
                autoComplete="off"
                onChange={(e) => setHost(e.target.value)}
              />
              <FieldDescription>{copy.hostHint}</FieldDescription>
            </Field>
          )}
          <Field orientation="horizontal" className="items-center">
            <Checkbox
              id="theme-owned"
              checked={owned}
              onCheckedChange={(v) => setOwned(v === true)}
            />
            <FieldLabel htmlFor="theme-owned">{copy.licenceConfirm}</FieldLabel>
          </Field>
          {ours ? null : <p className="text-caption text-muted-foreground">{copy.licence}</p>}
          <div className="flex justify-end">
            <Button disabled={!ready} onClick={handleImport}>
              <Upload aria-hidden="true" />
              {ours ? screen.confirm : copy.confirm}
            </Button>
          </div>
        </Card>
      ) : null}
      <ul className="flex flex-col gap-2.5">
        {(ours ? [] : screen.bullets).map((line) => (
          <li key={line} className="flex items-start gap-2.5 text-body text-foreground">
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            {line}
          </li>
        ))}
      </ul>
    </PageBody>
  )
}
