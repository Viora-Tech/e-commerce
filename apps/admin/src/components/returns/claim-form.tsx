'use client'

import { WARRANTY_PROBLEMS, type WarrantyProblem } from '@commerce/core/returns'
import { CheckIcon, Clock, type IconComponent, Package, Truck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import OptionSelect from '@/components/landed-cost/option-select'
import ChoiceCard from '@/components/layout/choice-card'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { createClaimContent, warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import { variantName } from './aftercare-types'
import ClaimMediaField from './claim-media-field'
import type { ClaimMedia, ClaimOrder } from './claim-types'
import { useReturnAction } from './use-return-action'

type ClaimFormProps = {
  picked: ClaimOrder
  /** The unit it is about, when opened from that unit's page. */
  start?: { variantId: string | null; serial: string } | null
}

const BACK = ['courier', 'customer', 'later'] as const
type Back = (typeof BACK)[number]
const BACK_ICON: Record<Back, IconComponent> = { courier: Truck, customer: Package, later: Clock }

/** Which item, what is wrong and how it comes back. The shop may claim past the end date. */
export default function ClaimForm({ picked, start = null }: ClaimFormProps) {
  // Hooks
  const copy = useCopy(createClaimContent)
  const { problem: words } = useCopy(warrantyDetailContent)
  const fmt = useFormat()
  const router = useRouter()
  const [lineId, setLineId] = useState(() => {
    const open = picked.lines.filter((l) => l.claimable > 0)
    return (open.find((l) => l.variantId === start?.variantId) ?? open[0])?.id ?? null
  })
  const [problem, setProblem] = useState<WarrantyProblem>('not_on')
  const [serial, setSerial] = useState(start?.serial ?? '')
  const [note, setNote] = useState('')
  const [media, setMedia] = useState<ClaimMedia[]>([])
  const [back, setBack] = useState<Back>('courier')
  const { busy, act } = useReturnAction(() => undefined)

  // Event handlers
  const handleCreate = () =>
    act(async () => {
      if (!lineId) return copy.which
      const row = await api.aftercare.createClaim({
        orderId: picked.order.id,
        orderLineId: lineId,
        problem,
        note: note.trim() || null,
        serialNumber: serial.trim() || null,
        photos: media.filter((m) => !m.video).map((m) => m.url),
        videoUrl: media.find((m) => m.video)?.url ?? null,
        wantedPickup: back === 'later' ? null : back,
      })
      router.push(routes.orders.returnDetail(row.id))
      return copy.created
    })

  // Render logic
  return (
    <>
      <DataCard title={copy.which} bodyClassName="flex flex-col gap-2">
        {picked.lines.map((l) => {
          const name = variantName(l.variantTitle, '')
          const cover = !l.endsAt
            ? copy.noWarranty
            : l.covered
              ? copy.covered(fmt.date(l.endsAt))
              : copy.ended(fmt.date(l.endsAt))
          return (
            <ChoiceCard
              key={l.id}
              layout="row"
              showCheck
              icon={Package}
              label={[l.title, name].filter(Boolean).join(' · ')}
              description={[
                copy.quantity(l.quantity),
                fmt.money(l.unitPricePaise),
                l.claimable > 0 ? cover : l.notSent ? copy.notSent : copy.already,
              ].join(' · ')}
              selected={lineId === l.id}
              disabled={l.claimable < 1}
              onSelect={() => setLineId(l.id)}
            />
          )
        })}
      </DataCard>
      <DataCard title={copy.problem} bodyClassName="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="claim-problem">{copy.what}</FieldLabel>
            <OptionSelect<WarrantyProblem>
              id="claim-problem"
              options={WARRANTY_PROBLEMS}
              labels={words.labels}
              value={problem}
              onChange={setProblem}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="claim-serial">{copy.serial}</FieldLabel>
            <Input
              id="claim-serial"
              maxLength={100}
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
            />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="claim-note">{copy.note}</FieldLabel>
          <Textarea
            id="claim-note"
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <ClaimMediaField media={media} onChange={setMedia} />
      </DataCard>
      <DataCard title={copy.back} bodyClassName="flex flex-col gap-2">
        {BACK.map((key) => (
          <ChoiceCard
            key={key}
            layout="row"
            showCheck
            icon={BACK_ICON[key]}
            label={copy.backOptions[key].label}
            description={copy.backOptions[key].hint}
            selected={back === key}
            onSelect={() => setBack(key)}
          />
        ))}
      </DataCard>
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href={routes.orders.returns()} />}
        >
          {copy.cancel}
        </Button>
        <Button loading={busy} disabled={!lineId} onClick={handleCreate}>
          <CheckIcon aria-hidden="true" />
          {copy.create}
        </Button>
      </div>
    </>
  )
}
