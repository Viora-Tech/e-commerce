import type { Metadata } from 'next'
import ZoneForm from '@/components/shipping-zones/zone-form'

export const metadata: Metadata = { title: 'Create shipping zone' }

type Param = string | string[] | undefined
type Props = { searchParams: Promise<{ profile?: Param; name?: Param; countries?: Param }> }

const one = (v: Param): string | null => (typeof v === 'string' ? v : null)

/** `?name=US&countries=US,CA`: a market's page asked for a zone for its countries. */
function prefillOf(name: Param, countries: Param) {
  const codes = (one(countries) ?? '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c))
  return codes.length ? { name: (one(name) ?? '').slice(0, 80), countryCodes: codes } : null
}

export default async function NewShippingZonePage({ searchParams }: Props) {
  const { profile, name, countries } = await searchParams
  return <ZoneForm zone={null} profileId={one(profile)} prefill={prefillOf(name, countries)} />
}
