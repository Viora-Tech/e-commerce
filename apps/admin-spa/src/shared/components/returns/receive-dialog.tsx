'use client'

import { PackageCheck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { toast } from 'sonner'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { returnDetailContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import ChoiceList from './choice-list'
import ReturnedSerialsField from './returned-serials-field'

type Condition = 'good' | 'used' | 'damaged'

type ReceiveDialogProps = {
  returnId: string
  open: boolean
  /** The store's "restock automatically" rule, the default for good items. */
  restockByDefault: boolean
  /** A warranty claim: the item is faulty until tested, so it starts as damaged and off sale. */
  faulty?: boolean
  onClose: () => void
  onDone: () => void
}

const isCondition = (v: string): v is Condition => v === 'good' || v === 'used' || v === 'damaged'

/** The parcel arrived: check the condition and choose whether it goes back in stock. */
export default function ReceiveDialog({
  returnId,
  open,
  restockByDefault,
  faulty = false,
  onClose,
  onDone,
}: ReceiveDialogProps) {
  // Hooks
  const copy = useCopy(returnDetailContent.receive)
  const returnDetailCopy = useCopy(returnDetailContent)
  const [condition, setCondition] = useState<Condition>(faulty ? 'damaged' : 'good')
  const [restock, setRestock] = useState(restockByDefault && !faulty)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [serials, setSerials] = useState<string[]>([])
  /* Asked only when more than one unit could have come back; a failed read asks nothing. */
  const { data: sent } = useLoad(
    async () => (open ? api.serials.getForReturn({ returnId }) : null),
    [open, returnId],
  )

  // Event handlers
  const handleCondition = (v: string) => {
    if (!isCondition(v)) return
    setCondition(v)
    // Only good items are sellable again; the merchant can still tick it by hand.
    setRestock(v === 'good' && restockByDefault)
  }

  const handleConfirm = async () => {
    setBusy(true)
    try {
      await api.returns.receive({
        id: returnId,
        condition,
        note: note.trim() || undefined,
        restock,
        ...(serials.length > 0 ? { serials } : {}),
      })
      toast.success(copy.done)
      onDone()
    } catch (err) {
      toast.error(errorText(err, returnDetailCopy.failed))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent busy={busy}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.body}</DialogDescription>
        </DialogHeader>
        <ChoiceList
          name="condition"
          value={condition}
          onChange={handleCondition}
          choices={[
            { value: 'good', label: copy.good },
            { value: 'used', label: copy.used },
            { value: 'damaged', label: copy.damaged },
          ]}
        />
        {sent?.mustPick ? (
          <ReturnedSerialsField
            serials={sent.units.map((u) => u.serial)}
            picked={serials}
            quantity={sent.quantity}
            onChange={setSerials}
          />
        ) : null}
        <Field orientation="horizontal" className="items-start">
          <Checkbox
            id="receive-restock"
            checked={restock}
            onCheckedChange={(v) => setRestock(Boolean(v))}
          />
          <div className="flex flex-col gap-0.5">
            <FieldLabel htmlFor="receive-restock">{copy.restock}</FieldLabel>
            <FieldDescription>{copy.restockHint}</FieldDescription>
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor="receive-note">{copy.note}</FieldLabel>
          <Textarea
            id="receive-note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {returnDetailCopy.cancel}
          </Button>
          <Button loading={busy} type="button" onClick={handleConfirm} disabled={busy}>
            <PackageCheck aria-hidden="true" />
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
