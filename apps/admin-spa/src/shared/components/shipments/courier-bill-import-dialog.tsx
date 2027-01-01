'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { type ChangeEvent, useState } from 'react'
import { toast } from 'sonner'
import FormDialog from '@/components/layout/form-dialog'
import { courierRechargesContent } from '@/data/courier-recharges'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type CourierBillImportDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The couriers to pick from (id and name); one entry fixes the courier. */
  couriers: { id: string; label: string }[]
  onImported?: () => void
}

/** The upload cap the server takes (core COURIER_BILL_MAX_BYTES). */
const MAX_BYTES = 8_000_000

/** The file as base64, read in the browser (an .xlsx is binary). */
async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/**
 * "Import courier bill": pick the courier and its wallet or billing export (.xlsx or .csv); the
 * server matches each AWB to this store's shipments and records the bill, then a toast says how
 * many matched and changed (shipments.importCourierBill).
 */
export default function CourierBillImportDialog({
  open,
  onOpenChange,
  couriers,
  onImported,
}: CourierBillImportDialogProps) {
  // Hooks
  const { import: copy } = useCopy(courierRechargesContent)
  const fmt = useFormat()
  const [provider, setProvider] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.files?.[0] ?? null
    if (next && next.size > MAX_BYTES) {
      toast.error(copy.tooLarge)
      e.target.value = ''
      setFile(null)
      return
    }
    setFile(next)
  }
  const handleOpenChange = (next: boolean) => {
    if (!next) setFile(null)
    onOpenChange(next)
  }
  const handleSubmit = async () => {
    const courier = provider ?? couriers[0]?.id
    if (!file || !courier) return
    setBusy(true)
    try {
      const r = await api.shipments.importCourierBill({
        provider: courier,
        fileName: file.name,
        dataBase64: await base64Of(file),
      })
      toast.success(copy.done(r.matched, r.updated), {
        description: r.unmatchedCount > 0 ? copy.unmatched(r.unmatchedCount) : undefined,
      })
      handleOpenChange(false)
      onImported?.()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const chosen = provider ?? couriers[0]?.id ?? null
  const items = Object.fromEntries(couriers.map((c) => [c.id, c.label]))

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={copy.title}
      description={copy.body}
      submitLabel={busy ? copy.busy : copy.submit}
      cancelLabel={copy.cancel}
      busy={busy}
      submitDisabled={!file || !chosen}
      dirty={file !== null}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-4">
        {couriers.length > 1 ? (
          <Field>
            <FieldLabel htmlFor="courier-bill-courier">{copy.courier}</FieldLabel>
            <Select items={items} value={chosen} onValueChange={(v) => v && setProvider(String(v))}>
              <SelectTrigger size="lg" id="courier-bill-courier" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {couriers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor="courier-bill-file">{copy.file}</FieldLabel>
          <Input
            id="courier-bill-file"
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={handleFile}
            disabled={busy}
          />
          <FieldDescription>
            {file
              ? copy.fileChosen(file.name, fmt.number(Math.ceil(file.size / 1024)))
              : copy.fileHelp}
          </FieldDescription>
        </Field>
      </div>
    </FormDialog>
  )
}
