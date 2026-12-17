import type { Metadata } from 'next'
import WarrantyLengthPage from '@/components/settings/warranty-length-page'
import { warrantyLengthContent } from '@/data/aftercare-settings'

export const metadata: Metadata = { title: warrantyLengthContent.title }

export default function Page() {
  return <WarrantyLengthPage />
}
