'use client'

import {
  CheckIcon,
  Clock,
  type IconComponent,
  Package,
  PackageOpen,
  Plus,
  Truck,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { useState } from 'react'
import OptionSelect from '@/components/landed-cost/option-select'
import ChoiceCard from '@/components/layout/choice-card'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { createClaimContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import { variantName } from './aftercare-types'
import ClaimMediaField from './claim-media-field'
import ClaimPieceCard, { type ClaimPiece } from './claim-piece-card'
import type { ClaimMedia, ClaimOrder } from './claim-types'
import { useReturnAction } from './use-return-action'

type ClaimFormProps = {
  picked: ClaimOrder
  /** The unit it is about, when opened from that unit's page. */
  start?: { variantId: string | null; serial: string } | null
}

const BACK = ['courier', 'customer', 'later', 'here'] as const
type Back = (typeof BACK)[number]
const BACK_ICON: Record<Back, IconComponent> = {
  courier: Truck,
  customer: Package,
  later: Clock,
  here: PackageOpen,
}
const CONDITIONS = ['damaged', 'used'] as const
type Condition = (typeof CONDITIONS)[number]

const newPiece = (lineId: string, n: number, serial = ''): ClaimPiece => ({
  key: `${lineId}-${n}`,
  lineId,
  problem: 'not_on',
  serial,
  note: '',
})

/**
 * Which items, what is wrong with each and how they come back. Every piece becomes its own claim,
 * because each is tested and settled alone. The shop may claim past the end date.
 */
export default function ClaimForm({ picked, start = null }: ClaimFormProps) {
  // Hooks
  const copy = useCopy(createClaimContent)
  const fmt = useFormat()
  const router = useRouter()
  const [pieces, setPieces] = useState<ClaimPiece[]>(() => {
    const open = picked.lines.filter((l) => l.claimable > 0)
    const first =
      open.find((l) => l.variantId === start?.variantId) ?? open.find((l) => l.covered) ?? open[0]
    return first ? [newPiece(first.id, 1, start?.serial)] : []
  })
  const [media, setMedia] = useState<ClaimMedia[]>([])
  const [back, setBack] = useState<Back>('courier')
  const [condition, setCondition] = useState<Condition>('damaged')
  const { busy, act } = useReturnAction(() => undefined)

  // Event handlers
  const handleToggle = (lineId: string) =>
    setPieces((all) =>
      all.some((p) => p.lineId === lineId)
        ? all.filter((p) => p.lineId !== lineId)
        : [...all, newPiece(lineId, 1)],
    )
  const handleAnother = (lineId: string) =>
    setPieces((all) => {
      const used = all.filter((p) => p.lineId === lineId)
      const next = Math.max(0, ...used.map((p) => Number(p.key.slice(lineId.length + 1)))) + 1
      return [...all, newPiece(lineId, next)]
    })
  const handleChange = (key: string, change: Partial<ClaimPiece>) =>
    setPieces((all) => all.map((p) => (p.key === key ? { ...p, ...change } : p)))
  const handleCreate = () =>
    act(async () => {
      const made = await api.aftercare.createClaims({
        orderId: picked.order.id,
        items: ordered.map(({ piece }) => ({
          orderLineId: piece.lineId,
          problem: piece.problem,
          note: piece.note.trim() || null,
          serialNumber: piece.serial.trim() || null,
        })),
        photos: media.filter((m) => !m.video).map((m) => m.url),
        videoUrl: media.find((m) => m.video)?.url ?? null,
        back,
        condition,
      })
      const [only] = made
      router.push(
        made.length === 1 && only ? routes.orders.returnDetail(only.id) : routes.orders.returns(),
      )
      return made.length === 1
        ? copy.created
        : copy.createdMany(made.map((c) => c.label).join(', '))
    })

  // Render logic
  // In the order's own product order, however they were ticked.
  const ordered = picked.lines.flatMap((line) =>
    pieces.filter((p) => p.lineId === line.id).map((piece, i) => ({ piece, line, n: i + 1 })),
  )
  const many = ordered.length > 1

  return (
    <>
      <DataCard title={copy.which} bodyClassName="flex flex-col gap-2">
        {picked.lines.length > 1 ? (
          <p className="text-caption text-muted-foreground">{copy.whichHint}</p>
        ) : null}
        {picked.lines.map((l) => {
          const name = variantName(l.variantTitle, '')
          const cover = !l.endsAt
            ? copy.noWarranty
            : l.covered
              ? copy.covered(fmt.date(l.endsAt))
              : copy.ended(fmt.date(l.endsAt))
          const count = pieces.filter((p) => p.lineId === l.id).length
          return (
            <div key={l.id} className="flex flex-col items-start gap-1 *:first:w-full">
              <ChoiceCard
                layout="row"
                showCheck
                icon={Package}
                label={[l.title, name].filter(Boolean).join(' · ')}
                description={[
                  copy.quantity(l.quantity),
                  fmt.money(l.unitPricePaise),
                  l.claimable > 0 ? cover : l.notSent ? copy.notSent : copy.already,
                ].join(' · ')}
                selected={count > 0}
                disabled={l.claimable < 1}
                onSelect={() => handleToggle(l.id)}
              />
              {count > 0 && count < l.claimable ? (
                <Button variant="ghost" size="sm" onClick={() => handleAnother(l.id)}>
                  <Plus aria-hidden="true" />
                  {copy.another(l.title)}
                </Button>
              ) : null}
            </div>
          )
        })}
      </DataCard>
      {ordered.map(({ piece, line, n }) => (
        <ClaimPieceCard
          key={piece.key}
          piece={piece}
          title={!many ? copy.problem : n > 1 ? copy.piece(line.title, n) : line.title}
          onChange={(change) => handleChange(piece.key, change)}
          onRemove={
            n > 1 ? () => setPieces((all) => all.filter((p) => p.key !== piece.key)) : undefined
          }
        >
          {many ? null : <ClaimMediaField media={media} onChange={setMedia} />}
        </ClaimPieceCard>
      ))}
      {many ? (
        <DataCard title={copy.shared}>
          <ClaimMediaField media={media} onChange={setMedia} />
        </DataCard>
      ) : null}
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
        {back === 'here' ? (
          <Field className="pt-2">
            <FieldLabel htmlFor="claim-condition">{copy.condition}</FieldLabel>
            <OptionSelect<Condition>
              id="claim-condition"
              options={CONDITIONS}
              labels={copy.conditions}
              value={condition}
              onChange={setCondition}
            />
            <FieldDescription>{copy.conditionHint}</FieldDescription>
          </Field>
        ) : null}
      </DataCard>
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href={routes.orders.returns()} />}
        >
          {copy.cancel}
        </Button>
        <Button loading={busy} disabled={ordered.length === 0} onClick={handleCreate}>
          <CheckIcon aria-hidden="true" />
          {many ? copy.createMany(ordered.length) : copy.create}
        </Button>
      </div>
    </>
  )
}
