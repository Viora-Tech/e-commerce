import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import CustomFormPage from '@/components/custom-form/custom-form-page'
import { loadCustomForm } from '@/lib/custom-form-view'

type Props = { params: Promise<{ storeId: string; slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { storeId, slug } = await params
  const form = await loadCustomForm(storeId, slug)
  return { title: form?.title ?? 'Form', robots: { index: false, follow: false } }
}

/**
 * A form the merchant built (Forms app), opened from its link with no sign-in. A draft, an
 * unknown slug and a store without the app answer 404; a closed form says it takes no answers.
 */
export default async function CustomFormRoute({ params }: Props) {
  const { storeId, slug } = await params
  const form = await loadCustomForm(storeId, slug)
  if (!form) notFound()
  return <CustomFormPage form={form} />
}
