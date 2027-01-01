'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { type ChangeEvent, useState } from 'react'
import { toast } from 'sonner'
import LocationSelect, { type StoreLocation } from '@/components/inventory/location-select'
import FormDialog from '@/components/layout/form-dialog'
import { serialAddContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { downloadCsv, toCsv } from '@/lib/csv'
import { readSerialCsv, type SerialCsvRow } from '@/lib/serial-csv'
import RefusedSerials from './refused-serials'

type ImportSerialsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  locations: StoreLocation[]
  onAdded: () => void
}

type Picked = { rows: SerialCsvRow[]; incomplete: number; shortened: number }

/** The most rows one call takes; a longer file goes in parts. */
const PER_CALL = 1000

/** "Import serials": a CSV with sku and serial, read in the browser and sent in parts. */
export default function ImportSerialsDialog({
  open,
  onOpenChange,
  locations,
  onAdded,
}: ImportSerialsDialogProps) {
  // Hooks
  const copy = useCopy(serialAddContent)
  const { importing: words } = useCopy(serialAddContent)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [locationId, setLocationId] = useState(
    () => (locations.find((l) => l.fulfilsOnlineOrders) ?? locations[0])?.id,
  )
  const [sent, setSent] = useState<number | null>(null)
  const [refused, setRefused] = useState<{ serial: string; message: string }[]>([])

  // Helpers
  const reset = () => {
    setPicked(null)
    setProblem(null)
    setSent(null)
    setRefused([])
  }

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    if (!next) reset()
    onOpenChange(next)
  }
  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    reset()
    if (!file) return
    const text = await file.text().catch(() => null)
    if (text === null) {
      setProblem(words.unreadable)
      return
    }
    const read = readSerialCsv(text)
    if (read.ok) {
      setPicked({ rows: read.rows, incomplete: read.incomplete, shortened: read.shortened })
      return
    }
    const reasons = { columns: words.noColumns, rows: words.noRows, shortened: words.onlyShortened }
    setProblem(reasons[read.reason])
  }
  const handleSample = () =>
    downloadCsv(
      words.sampleFile,
      toCsv(
        ['sku', 'serial'],
        [
          ['MOUSE-BLK', 'SN-0001'],
          ['MOUSE-BLK', 'SN-0002'],
        ],
      ),
    )
  const handleSubmit = async () => {
    if (!picked) return
    const notAdded: { serial: string; message: string }[] = []
    let added = 0
    let done = 0
    setSent(0)
    try {
      for (let i = 0; i < picked.rows.length; i += PER_CALL) {
        const rows = picked.rows.slice(i, i + PER_CALL)
        const r = await api.serials.importRows({ rows, locationId })
        added += r.added.length
        notAdded.push(...r.refused)
        done += rows.length
        setSent(done)
      }
    } catch (err) {
      toast.error(errorText(err, words.failed), {
        description: done > 0 ? words.partly(done) : undefined,
      })
      setSent(null)
      if (added > 0) onAdded()
      return
    }
    if (added > 0) {
      toast.success(copy.done(added))
      onAdded()
    }
    if (notAdded.length === 0) {
      handleOpenChange(false)
      return
    }
    reset()
    setRefused(notAdded)
  }

  // Render logic
  const skus = new Set(picked?.rows.map((r) => r.sku.toLowerCase())).size

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={words.title}
      description={words.body}
      submitLabel={words.start}
      cancelLabel={refused.length > 0 ? copy.close : copy.cancel}
      submitDisabled={!picked}
      onSubmit={handleSubmit}
    >
      <div className="flex min-w-0 flex-col gap-4">
        {locations.length > 1 && locationId ? (
          <Field>
            <FieldLabel htmlFor="import-serials-location">{copy.location}</FieldLabel>
            <LocationSelect
              id="import-serials-location"
              locations={locations}
              value={locationId}
              onChange={setLocationId}
              className="w-full"
            />
          </Field>
        ) : null}
        <Field data-invalid={problem ? true : undefined}>
          <FieldLabel htmlFor="import-serials-file">{words.choose}</FieldLabel>
          <Input
            id="import-serials-file"
            type="file"
            accept=".csv,text/csv"
            aria-invalid={problem ? true : undefined}
            onChange={handleFile}
            disabled={sent !== null}
          />
          <FieldDescription aria-live="polite" className="tabular-nums">
            {problem ? (
              <span className="text-danger">{problem}</span>
            ) : sent !== null && picked ? (
              words.progress(sent, picked.rows.length)
            ) : picked ? (
              <>
                {words.found(picked.rows.length, skus)}
                {picked.incomplete > 0 ? ` · ${words.incomplete(picked.incomplete)}` : null}
                {picked.shortened > 0 ? (
                  <span className="mt-1 block text-danger">
                    {words.shortened(picked.shortened)}
                  </span>
                ) : null}
              </>
            ) : null}
          </FieldDescription>
        </Field>
        <Button
          type="button"
          variant="link"
          className="h-auto w-fit p-0 text-body"
          onClick={handleSample}
        >
          {words.sample}
        </Button>
        <RefusedSerials refused={refused} />
      </div>
    </FormDialog>
  )
}
