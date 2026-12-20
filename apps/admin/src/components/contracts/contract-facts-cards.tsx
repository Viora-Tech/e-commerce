'use client'

import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { contractPageContent, contractsContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { dayDate, termsLabel } from './contract-labels'
import type { ContractDetail } from './contract-types'

type ContractFactsCardsProps = { contract: ContractDetail }

/** Labels in one column, values lined up beside them, as on the approved screen. */
const FACTS = 'grid-cols-[6.5rem_minmax(0,1fr)] gap-y-3 [&_dd]:justify-start [&_dd]:text-left'

/** The side cards: who signed and how, and the terms in the contract. */
export default function ContractFactsCards({ contract }: ContractFactsCardsProps) {
  // Hooks
  const { signature: copy, terms } = useCopy(contractPageContent)
  const shared = useCopy(contractsContent)
  const fmt = useFormat()

  // Render logic
  const copySent = contract.snapshot
  const startsOn = copySent?.startsOn ?? contract.startsOn
  const endsOn = copySent?.endsOn ?? contract.endsOn

  return (
    <>
      {contract.signedAt ? (
        <DataCard title={copy.heading} bodyClassName="flex flex-col gap-3">
          <KeyValueList
            variant="grid"
            className={FACTS}
            rows={[
              { label: copy.name, value: contract.signedName },
              { label: copy.company, value: copySent?.companyName ?? contract.companyName },
              { label: copy.signed, value: fmt.dateTime(contract.signedAt) },
              { label: copy.agreed, value: copy.agreedValue },
              { label: copy.sentTo, value: contract.sentToEmail },
            ]}
          />
          <p className="text-caption text-muted-foreground">{copy.note}</p>
        </DataCard>
      ) : null}
      <DataCard title={contract.inForce ? terms.inUse : terms.heading}>
        <KeyValueList
          variant="grid"
          className={FACTS}
          rows={[
            {
              label: terms.payment,
              value: termsLabel(shared.terms, contract.paymentTerms, shared.notSet),
            },
            { label: terms.prices, value: copySent?.priceList?.name ?? terms.noPrices },
            { label: terms.starts, value: fmt.date(dayDate(startsOn)) },
            { label: terms.ends, value: endsOn ? fmt.date(dayDate(endsOn)) : terms.noEnd },
          ]}
        />
      </DataCard>
    </>
  )
}
