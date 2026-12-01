import { redirect } from 'next/navigation'
import { routes } from '@/lib/routes'

/** Change plan moved under Settings › Plan (1 Dec 2026); old links land there. */
export default function Page() {
  redirect(routes.settings.billingPlans())
}
