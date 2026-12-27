import { shippingProfileQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import ProfileForm from '@/components/shipping-zones/profile-form'
import NotFoundPage from '../not-found-page'

/** One shipping profile: the Next page's ProfileForm, unchanged. */
export default function ShippingProfileRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/settings/shipping/profiles/$id/' })
  const { data } = useSuspenseQuery(shippingProfileQuery(id))

  // Early returns
  if (!data.profile) return <NotFoundPage />

  // Render logic
  return (
    <ProfileForm
      key={new Date(data.profile.updatedAt).toISOString()}
      profile={data.profile}
      othersHaveAreas={data.othersHaveAreas}
    />
  )
}
