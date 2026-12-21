import { useState } from 'react'
import { discountsCopy } from '@/data/discounts'
import { unfinishedCopy } from '@/data/unfinished'
import { discountValue } from '@/lib/discount-words'
import { type BasketDetail, basketMessage, type MessageKind, worksFor } from '@/lib/unfinished'
import { useCan } from './use-member'
import { useStores } from './use-stores'
import { useRunningCodes } from './use-unfinished'

/**
 * The WhatsApp message of one basket: the kind, the code in it, and what the member changed. An
 * edit is kept per kind and code, so looking at another kind loses nothing. English on purpose,
 * as the customer reads it.
 */
export function useBasketMessage(basket: BasketDetail | undefined) {
  const can = useCan()
  const stores = useStores()
  const [kind, setKind] = useState<MessageKind>('reminder')
  const [code, setCode] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const mayCode = can('discounts.read')
  const running = useRunningCodes(mayCode && kind === 'code')

  const codes = basket && running.data ? worksFor(running.data, basket) : undefined
  const picked = codes?.find((d) => d.code === code) ?? null
  const slot = `${kind}-${picked?.code ?? ''}`
  const link = basket?.recoveryUrl ?? ''
  const store = stores.data?.stores.find(
    (s) => s.organizationId === stores.data?.activeOrganizationId,
  )
  const written =
    !basket || (kind === 'code' && !picked)
      ? null
      : basketMessage(
          kind,
          basket,
          {
            store: store?.name ?? null,
            link,
            code: picked?.code,
            offer: picked ? discountValue(picked, discountsCopy.value) : undefined,
          },
          unfinishedCopy.message.texts,
        )
  const text = written === null ? null : (edits[slot] ?? written)
  const kinds: MessageKind[] = mayCode ? ['reminder', 'why', 'code'] : ['reminder', 'why']

  return {
    /** What WhatsApp opens with; null until there is something to send. */
    text: text?.trim() ? text : null,
    card: {
      kind,
      kinds,
      text: text ?? '',
      hasLink: !!link && !!text?.includes(link),
      codes,
      codesError: running.error,
      code: picked?.code ?? null,
      onKind: setKind,
      onCode: setCode,
      onText: (next: string) => setEdits({ ...edits, [slot]: next }),
    },
  }
}
