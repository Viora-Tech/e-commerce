import { View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCopy } from '@/lib/copy'
import { longDate, money } from '@/lib/format'
import type { SerialUnit } from '@/lib/serial-types'
import Divider from './divider'
import MoneyLine from './money-line'
import SerialProductLine from './serial-product-line'
import TrayCard from './tray-card'

type SerialUnitProductProps = { unit: SerialUnit }

/** The product with where the unit came from, what it sold for and until when it is covered. */
export default function SerialUnitProduct({ unit }: SerialUnitProductProps) {
  // Hooks
  const { unit: copy } = useCopy(serialsCopy, serialsHi)

  // Render logic
  const { product, warranty, order } = unit
  const sold = order?.soldAt ?? order?.placedAt
  const price = unit.unitPricePaise

  return (
    <TrayCard gapClass="gap-3">
      <SerialProductLine
        title={product.title}
        variant={product.variantTitle}
        sub={product.sku}
        imageUrl={product.imageUrl}
      />
      <Divider />
      <View className="gap-2.5">
        <MoneyLine label={copy.supplier} value={unit.supplier?.name ?? copy.noSupplier} />
        {unit.location ? <MoneyLine label={copy.location} value={unit.location.name} /> : null}
        {order && price !== null ? <MoneyLine label={copy.paid} value={money(price)} /> : null}
        {sold ? <MoneyLine label={copy.soldOn} value={longDate(sold)} /> : null}
        {unit.replaces ? <MoneyLine label={copy.replaces} value={unit.replaces.serial} /> : null}
        {unit.replacedBy ? (
          <MoneyLine label={copy.replacedBy} value={unit.replacedBy.serial} />
        ) : null}
        {warranty.endsAt ? (
          <MoneyLine
            label={warranty.state === 'ended' ? copy.endedOn : copy.until}
            value={longDate(warranty.endsAt)}
            strong
          />
        ) : null}
      </View>
    </TrayCard>
  )
}
