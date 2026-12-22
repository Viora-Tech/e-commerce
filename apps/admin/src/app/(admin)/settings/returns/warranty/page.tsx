import { redirect } from 'next/navigation'
import { routes } from '@/lib/routes'

/** The old warranty length list now lives in the "What customers can ask for" card on Returns. */
export default function Page() {
  redirect(routes.settings.returns())
}
