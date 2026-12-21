import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import ShippingPage from '@/components/shipping-settings/shipping-page'
import { routes } from '@/lib/routes'

export const metadata: Metadata = { title: 'Shipping & delivery' }

type Props = { searchParams: Promise<{ open?: string | string[] }> }

export default async function Page({ searchParams }: Props) {
  // Packages opened in place here until 21 Dec 2026; saved links go to their own page.
  if ((await searchParams).open === 'boxes') redirect(routes.settings.packages())
  return <ShippingPage />
}
