import DetailPageSkeleton from '@/components/layout/detail-page-skeleton'

/** Inbox › Agent: one column of cards. */
export default function Loading() {
  return <DetailPageSkeleton frame="full" back={false} actions={1} main={3} />
}
