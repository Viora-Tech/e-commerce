import type { Metadata } from 'next'
import RolesPage from '@/components/staff/roles-page'
import { staffContent } from '@/data/staff'

export const metadata: Metadata = { title: staffContent.roles.heading }

/** Roles are read fresh on every visit, never from a cached render (#1623). */
export const dynamic = 'force-dynamic'

export default function Page() {
  return <RolesPage />
}
