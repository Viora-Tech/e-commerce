'use client'

import type { DomainView } from '@commerce/core'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogClose, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { useEffect, useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'

export type DomainType = 'primary' | 'redirect' | 'alias'

type DomainTypeDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  domain: DomainView
  primaryHostname: string | null
  /** Connected with an active certificate: only then can it become primary. */
  canBePrimary: boolean
  saving: boolean
  onSave: (type: DomainType) => void
}

const typeOf = (d: DomainView): DomainType =>
  d.isPrimary ? 'primary' : d.redirectToPrimary ? 'redirect' : 'alias'

/** Shopify's "Change domain type": primary, redirecting to the primary, or an alias. */
export default function DomainTypeDialog({
  open,
  onOpenChange,
  domain,
  primaryHostname,
  canBePrimary,
  saving,
  onSave,
}: DomainTypeDialogProps) {
  // Hooks
  const copy = useCopy(domainsContent.detail)
  const [selected, setSelected] = useState<DomainType>(typeOf(domain))

  useEffect(() => {
    if (open) setSelected(typeOf(domain))
  }, [open, domain])

  // Render logic
  const current = typeOf(domain)
  const options: { value: DomainType; label: string; help: string; disabled: boolean }[] = [
    {
      value: 'primary',
      label: copy.target.primary,
      help: canBePrimary ? copy.typeDialog.primaryHelp : copy.primaryBlocked,
      disabled: !canBePrimary,
    },
    {
      value: 'redirect',
      label: copy.target.redirecting,
      help: copy.typeDialog.redirectHelp(primaryHostname),
      disabled: false,
    },
    {
      value: 'alias',
      label: copy.target.alias,
      help: copy.typeDialog.aliasHelp,
      disabled: false,
    },
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent busy={saving}>
        <DialogHeader>
          <DialogTitle>{copy.typeDialog.title(domain.hostname)}</DialogTitle>
        </DialogHeader>
        <RadioGroup value={selected} onValueChange={(v) => setSelected(v as DomainType)}>
          {options.map((o) => (
            <Field key={o.value} orientation="horizontal" data-disabled={o.disabled || undefined}>
              <RadioGroupItem id={`type-${o.value}`} value={o.value} disabled={o.disabled} />
              <FieldContent>
                <FieldLabel htmlFor={`type-${o.value}`} className="font-normal">
                  {o.label}
                  {o.value === current ? ` ${copy.typeDialog.current}` : ''}
                </FieldLabel>
                <FieldDescription>{o.help}</FieldDescription>
              </FieldContent>
            </Field>
          ))}
        </RadioGroup>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>{copy.typeDialog.cancel}</DialogClose>
          <Button
            loading={saving}
            disabled={saving || selected === current}
            onClick={() => onSave(selected)}
          >
            {copy.typeDialog.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
