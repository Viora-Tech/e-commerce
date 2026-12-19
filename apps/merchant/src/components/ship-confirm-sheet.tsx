import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { shipHi } from '@/data/hi/ship'
import { serialsCopy } from '@/data/serials'
import { shipCopy } from '@/data/ship'
import type { BookProblem } from '@/hooks/use-book-parcel'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import { insuranceAdds, notInStock, type ParsedPackage, rowPrice } from '@/lib/ship-flow'
import type { CourierRow, DraftOrder, DraftParcel } from '@/lib/shipment-types'
import ConfirmSheet from './confirm-sheet'
import MoneyLine from './money-line'
import TrayCard from './tray-card'

type ShipConfirmSheetProps = {
  open: boolean
  order: DraftOrder
  parcel: DraftParcel
  parsed: ParsedPackage
  row: CourierRow
  insured: boolean
  /** Units that take a serial number and go out without one; 0 for most orders. */
  withoutSerial: number
  busy: boolean
  problem: BookProblem | null
  onBook: () => void
  onCheck: () => void
  onClose: () => void
}

/** The last look before money is spent: courier, price, cash to collect, weight and who to. */
export default function ShipConfirmSheet({
  open,
  order,
  parcel,
  parsed,
  row,
  insured,
  withoutSerial,
  busy,
  problem,
  onBook,
  onCheck,
  onClose,
}: ShipConfirmSheetProps) {
  // Hooks
  const copy = useCopy(shipCopy, shipHi)
  const { pack } = useCopy(serialsCopy, serialsHi)

  // Render logic
  const { confirm, errors } = copy
  const price = rowPrice(row, insured)
  const cover = insured ? insuranceAdds(row) : 0
  const cod = parsed.codAmountPaise
  const waiting = notInStock(parcel)
  const unsure = problem?.kind === 'unsure'
  const error = !problem
    ? null
    : problem.kind === 'refused'
      ? (problem.message ?? errors.failed)
      : errors[problem.kind]

  return (
    <ConfirmSheet
      open={open}
      title={confirm.title}
      body={fill(confirm.body, { courier: row.providerLabel })}
      confirmLabel={unsure ? errors.check : confirm.action}
      disabled={problem?.kind === 'queued'}
      busy={busy}
      error={error}
      onConfirm={unsure ? onCheck : onBook}
      onClose={onClose}
    >
      <TrayCard gapClass="gap-2.5">
        <MoneyLine label={confirm.courier} value={row.providerLabel} />
        <MoneyLine
          label={confirm.price}
          value={price === null ? copy.noPrice : money(price)}
          strong
        />
        {insured && cover === null ? (
          <MoneyLine label={confirm.insuredNoPrice} value={copy.insuranceUnknown} />
        ) : cover ? (
          <MoneyLine label={confirm.insurance} value={money(cover)} />
        ) : null}
        <MoneyLine
          label={confirm.cod}
          value={cod === undefined ? confirm.prepaid : money(cod)}
          strong={cod !== undefined}
        />
        <MoneyLine label={confirm.weight} value={`${count(parsed.weightGrams)} g`} />
        <MoneyLine
          label={confirm.to}
          value={[order.customerName, order.city, order.pincode].filter(Boolean).join(', ')}
        />
      </TrayCard>
      {waiting.length > 0 ? (
        <View className="rounded-tile bg-warn-soft px-3.5 py-3">
          <Text className="font-body-medium text-note text-warn-ink">
            {fill(copy.stockWarning, { items: waiting.join(', ') })}
          </Text>
        </View>
      ) : null}
      {withoutSerial > 0 ? (
        <View className="rounded-tile bg-warn-soft px-3.5 py-3">
          <Text className="font-body-medium text-note text-warn-ink">
            {withoutSerial === 1 ? pack.warnOne : fill(pack.warn, { n: count(withoutSerial) })}
          </Text>
        </View>
      ) : null}
    </ConfirmSheet>
  )
}
