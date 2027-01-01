import DetailPageSkeleton from '@/components/layout/detail-page-skeleton'

/* A contract: progress and its copy beside the signature, terms and draft order cards. */
export default function Loading() {
  return <DetailPageSkeleton frame="detail" actions={1} main={2} side={3} />
}
