import DetailPageSkeleton from '@/components/layout/detail-page-skeleton'

/** The order page as it usually opens (the Next `orders/[id]/loading.tsx`). */
export default function OrderDetailSkeleton() {
  // Render logic
  return <DetailPageSkeleton frame="order" actions={3} main={4} side={3} />
}
