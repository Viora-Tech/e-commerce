'use client'

import { CHALLAN_REASON_MAX } from '@commerce/invoices'
import { parseRupees } from '@commerce/money'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import MoneyInput from '@/components/fields/money-input'
import FormDialog from '@/components/layout/form-dialog'
import { gstChallanContent } from '@/data/gst-challan'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { openFile } from './save-file'

type ChallanDialogProps = {
  orderId: string
  onClose: () => void
  /** A challan was made, even when its PDF then failed to open: the card reads again. */
  onMade: () => void
}

type Plan = Awaited<ReturnType<typeof api.gstInvoices.challans.plan>>

const REASON_MIN = 3

/**
 * "Make delivery challan": the reason and the declared value, both filled in to start with, then
 * its PDF opens for printing. Mounted only while open, so it always reads the order as it is now.
 */
export default function ChallanDialog({ orderId, onClose, onMade }: ChallanDialogProps) {
  // Hooks
  const copy = useCopy(gstChallanContent)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [value, setValue] = useState('')

  useEffect(() => {
    let gone = false
    api.gstInvoices.challans.plan({ orderId }).then(
      (p) => {
        if (gone) return
        setPlan(p)
        setReason(p.reason)
        setValue(p.suggestedValuePaise > 0 ? (p.suggestedValuePaise / 100).toFixed(2) : '')
      },
      (err: unknown) => !gone && setProblem(errorText(err, copy.dialog.failed)),
    )
    return () => {
      gone = true
    }
  }, [orderId, copy.dialog.failed])

  // Event handlers
  const handleSubmit = async () => {
    const valuePaise = parseRupees(value)
    if (!valuePaise) return
    let made: Awaited<ReturnType<typeof api.gstInvoices.challans.make>> | null = null
    try {
      // The tab opens at the click, before the wait, or the browser blocks it.
      await openFile(async () => {
        made = await api.gstInvoices.challans.make({ orderId, reason: reason.trim(), valuePaise })
        toast.success(made.created ? copy.made(made.number) : copy.alreadyMade(made.number))
        return api.gstInvoices.challans.download({ id: made.id })
      })
    } catch (err) {
      toast.error(errorText(err, made ? copy.row.failed : copy.dialog.failed))
      // Not made: the dialog stays open as typed. Made: its row on the card prints it.
      if (!made) throw err
    }
    onMade()
    onClose()
  }

  // Render logic
  const paise = parseRupees(value)
  const valueInvalid = value.trim() !== '' && (paise === null || paise <= 0)
  const ready = plan !== null && reason.trim().length >= REASON_MIN && (paise ?? 0) > 0

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={copy.dialog.title}
      description={copy.dialog.body}
      submitLabel={copy.dialog.submit}
      submitDisabled={!ready}
      onSubmit={handleSubmit}
    >
      {problem ? (
        <Alert tone="danger">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : !plan ? (
        <p className="text-body text-muted-foreground">{copy.dialog.loading}</p>
      ) : (
        <>
          <Field>
            <FieldLabel htmlFor="challan-reason">{copy.dialog.reason}</FieldLabel>
            <Textarea
              id="challan-reason"
              rows={2}
              maxLength={CHALLAN_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <FieldDescription>{copy.dialog.reasonHelp}</FieldDescription>
          </Field>
          <Field data-invalid={valueInvalid || undefined}>
            <FieldLabel htmlFor="challan-value">{copy.dialog.value}</FieldLabel>
            <MoneyInput
              id="challan-value"
              value={value}
              onChange={setValue}
              invalid={valueInvalid}
            />
            {valueInvalid ? (
              <FieldError>{copy.dialog.valueInvalid}</FieldError>
            ) : (
              <FieldDescription>{copy.dialog.valueHelp}</FieldDescription>
            )}
          </Field>
          {plan.missingHsn.length ? (
            <Alert tone="warning">
              <AlertDescription>{copy.dialog.missingHsn(plan.missingHsn)}</AlertDescription>
            </Alert>
          ) : null}
          {plan.inInvoiceQueue ? (
            <Alert tone="warning">
              <AlertDescription>{copy.dialog.inQueue}</AlertDescription>
            </Alert>
          ) : null}
          <p className="text-caption text-muted-foreground">{copy.dialog.advice}</p>
        </>
      )}
    </FormDialog>
  )
}
