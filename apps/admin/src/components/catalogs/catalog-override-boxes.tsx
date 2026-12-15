import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@commerce/ui/shadcn/input-group'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { draftOf, type FixedPriceDraft } from './catalog-form-state'

type CatalogOverrideBoxesProps = {
  variantId: string
  title: string
  currencies: string[]
  prices: FixedPriceDraft[]
  disabled: boolean
  onAmount: (currency: string, amount: string) => void
}

/** One variant's fixed prices under Price overrides: a box for each market currency. */
export default function CatalogOverrideBoxes({
  variantId,
  title,
  currencies,
  prices,
  disabled,
  onAmount,
}: CatalogOverrideBoxesProps) {
  // Hooks
  const { form: copy, priceTable } = useCopy(catalogsContent)

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {currencies.map((currency) => (
        <InputGroup key={currency}>
          <InputGroupAddon>
            <InputGroupText>{currency}</InputGroupText>
          </InputGroupAddon>
          <InputGroupInput
            inputMode="decimal"
            aria-label={`${copy.amount(currency)}: ${title}`}
            placeholder={priceTable.auto}
            title={priceTable.autoHelp}
            value={draftOf(prices, variantId, currency)?.amount ?? ''}
            disabled={disabled}
            onChange={(e) => onAmount(currency, e.target.value)}
          />
        </InputGroup>
      ))}
    </div>
  )
}
