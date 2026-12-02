import ListPageSkeleton from '@/components/layout/list-page-skeleton'
import { courierRechargesContent } from '@/data/courier-recharges'

/* A list page: header with its import button, then the table. */
export default function Loading() {
  return <ListPageSkeleton title={courierRechargesContent.disputes.title} actions={1} tiles={0} />
}
