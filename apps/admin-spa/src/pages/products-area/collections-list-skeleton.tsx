import ListPageSkeleton from '@/components/layout/list-page-skeleton'

/** Collections while they load: the list skeleton without stat tiles, as in Next. */
export default function CollectionsListSkeleton() {
  // Render logic
  return <ListPageSkeleton tiles={0} />
}
