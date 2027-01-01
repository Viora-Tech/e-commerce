'use client'

import type { ReturnPolicy } from '@commerce/core/returns'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { askRulesContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import AskRuleFields, { type AskRuleValue, lengthOk } from './ask-rule-fields'

type AskDefaultsDialogProps = {
  policy: ReturnPolicy
  onPatch: (p: Partial<ReturnPolicy>) => void
  onClose: () => void
}

/**
 * "All other products": the shop's own switches (online returns, exchanges, the usual warranty)
 * in the rule form. It only changes the page's form, so the Save bar saves it with the rest.
 */
export default function AskDefaultsDialog({ policy, onPatch, onClose }: AskDefaultsDialogProps) {
  // Hooks
  const { dialog: copy } = useCopy(askRulesContent)
  const [value, setValue] = useState<AskRuleValue>({
    refund: policy.enabled,
    exchange: policy.exchanges,
    length: String(policy.warranty.enabled ? policy.warranty.length : 0),
    unit: policy.warranty.unit,
    askSerial: policy.warranty.askSerial,
  })

  // Event handlers
  const handleSubmit = () => {
    const w = policy.warranty
    const length = Number(value.length)
    onPatch({
      enabled: value.refund,
      exchanges: value.exchange,
      // 0 turns claims off and keeps the saved length for when they are turned on again.
      warranty: {
        ...w,
        enabled: length > 0,
        length: length > 0 ? length : w.length,
        unit: value.unit,
        askSerial: value.askSerial,
      },
    })
    onClose()
  }

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={copy.editDefaults}
      description={copy.defaultsHint}
      submitLabel={copy.done}
      submitDisabled={!lengthOk(value.length)}
      onSubmit={handleSubmit}
    >
      <AskRuleFields
        id="ask-defaults"
        value={value}
        onChange={setValue}
        exchangesOn
        refundHint={copy.refundDefaultHint}
      />
    </FormDialog>
  )
}
