import DetailPageSkeleton from '@/components/layout/detail-page-skeleton'

/* This unit, who has it and its life; warranty, where it came from and the shipment. */
export default function Loading() {
  return <DetailPageSkeleton frame="detail" actions={2} main={3} side={3} />
}
