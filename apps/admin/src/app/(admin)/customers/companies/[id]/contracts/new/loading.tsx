import DetailPageSkeleton from '@/components/layout/detail-page-skeleton'

/* New contract: the text, prices and draft order cards beside who signs and what they get. */
export default function Loading() {
  return <DetailPageSkeleton frame="detail" actions={2} main={3} side={2} />
}
