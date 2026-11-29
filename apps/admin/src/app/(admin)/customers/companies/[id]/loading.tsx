import DetailPageSkeleton from '@/components/layout/detail-page-skeleton'

/* The company page's shape: the header's More actions, the four-tile summary strip, the main
   column (contacts, orders) and the side column (company, billing, shipping, note). */
export default function Loading() {
  return <DetailPageSkeleton frame="detail" actions={1} strip={4} main={2} side={4} />
}
