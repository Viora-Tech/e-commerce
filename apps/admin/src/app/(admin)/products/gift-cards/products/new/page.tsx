import type { Metadata } from 'next'
import GiftCardProductForm from '@/components/gift-cards/gift-card-product-form'

export const metadata: Metadata = { title: 'Create gift card product' }

export default function NewGiftCardProductPage() {
  return <GiftCardProductForm />
}
