import { useParams } from '@tanstack/react-router'
import CustomDataOwnerPage from '@/components/metaobjects/custom-data-owner-page'
import { ownerBySlug } from '@/data/custom-data'
import NotFoundPage from '../not-found-page'

/** Settings › Custom data › one kind of record (products, orders...). */
export default function CustomDataOwnerRoutePage() {
  // Hooks
  const { owner } = useParams({ from: '/_admin/settings/custom-data/$owner/' })

  // Helpers
  const found = ownerBySlug(owner)

  // Early returns
  if (!found) return <NotFoundPage />

  // Render logic
  return <CustomDataOwnerPage key={found.owner} owner={found.owner} tab={found.tab} />
}
