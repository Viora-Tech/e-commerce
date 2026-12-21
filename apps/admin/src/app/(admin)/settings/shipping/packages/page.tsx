import type { Metadata } from 'next'
import { Suspense } from 'react'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import PackagesPage from '@/components/shipping-packages/packages-page'

export const metadata: Metadata = { title: 'Packages' }

export default function Page() {
  return (
    <Suspense fallback={<SectionPageSkeleton rows={8} />}>
      <PackagesPage />
    </Suspense>
  )
}
