import { staffRolesQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { roleEditorKey } from '@/components/staff/role-access'
import RoleEditor from '@/components/staff/role-editor'
import NotFoundPage from '../not-found-page'

/** One staff role: the Next page's RoleEditor, unchanged. */
export default function RoleDetailRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/settings/staff/roles/$id/' })
  const { data: roles } = useSuspenseQuery(staffRolesQuery())

  // Helpers
  const role = roles.find((r) => r.id === id)

  // Early returns
  if (!role) return <NotFoundPage />

  // Render logic
  // Keyed by what is saved: a fresh read that differs mounts a fresh form (#1623).
  return <RoleEditor key={roleEditorKey(role)} initial={role} />
}
