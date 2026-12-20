import type { Permission } from '@commerce/core/permissions'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** What the signed-in member may do in the open store (`staff.me`, the web admin's own read). */
export function useMember() {
  return useQuery({ queryKey: ['staff', 'me'], queryFn: () => api.staff.me() })
}

/**
 * `can('products.write')`: hides what the server would refuse. False until the answer is in, so a
 * button never shows and then goes away. The server checks again on every call.
 */
export function useCan(): (permission: Permission) => boolean {
  const { data } = useMember()
  return (permission) => !!data && (data.isOwner || data.permissions.includes(permission))
}

/**
 * Like `useCan`, but yes until the answer is in: Home asks for its figures at once instead of
 * waiting for the role first. What the role may not see is refused, and its card stays away.
 */
export function useMay(permission: Permission): boolean {
  const { data } = useMember()
  return !data || data.isOwner || data.permissions.includes(permission)
}
