'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { useReturnAction } from './use-return-action'

type SendBackDialogProps = {
  returnId: string
  open: boolean
  onClose: () => void
  onDone: () => void
}

/** Note the courier the same item went back with. It books nothing. */
export default function SendBackDialog({ returnId, open, onClose, onDone }: SendBackDialogProps) {
  // Hooks
  const { sendBack: copy } = useCopy(warrantyDetailContent)
  const [courier, setCourier] = useState('')
  const [waybill, setWaybill] = useState('')
  const { busy, act } = useReturnAction(onDone)

  // Event handlers
  const handleSubmit = async () => {
    await act(async () => {
      await api.aftercare.sendItemBack({ id: returnId, courier, waybill })
      return copy.done
    })
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onClose}
      title={copy.title}
      description={copy.body}
      submitLabel={copy.confirm}
      busy={busy}
      dirty={courier !== '' || waybill !== ''}
      onSubmit={handleSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="send-back-courier">{copy.courier}</FieldLabel>
          <Input
            id="send-back-courier"
            maxLength={80}
            value={courier}
            onChange={(e) => setCourier(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="send-back-waybill">{copy.waybill}</FieldLabel>
          <Input
            id="send-back-waybill"
            maxLength={80}
            className="font-mono"
            value={waybill}
            onChange={(e) => setWaybill(e.target.value)}
          />
        </Field>
      </div>
    </FormDialog>
  )
}
