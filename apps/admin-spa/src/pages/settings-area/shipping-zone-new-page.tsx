import { useOpenedSearch } from '@spa/lib/use-opened-search'
import ZoneForm from '@/components/shipping-zones/zone-form'

type Param = string | string[] | undefined

const one = (v: Param): string | null => (typeof v === 'string' ? v : null)

/** `?name=US&countries=US,CA`: a market's page asked for a zone for its countries. */
function prefillOf(name: Param, countries: Param) {
  const codes = (one(countries) ?? '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c))
  return codes.length ? { name: (one(name) ?? '').slice(0, 80), countryCodes: codes } : null
}

/** Create shipping zone, for a profile (`?profile=`) or prefilled by a market. */
export default function ShippingZoneNewPage() {
  // Hooks
  const { profile, name, countries } = useOpenedSearch()

  // Render logic
  return <ZoneForm zone={null} profileId={one(profile)} prefill={prefillOf(name, countries)} />
}
