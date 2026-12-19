import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { AppState } from 'react-native'
import { useAuth } from '@/hooks/use-auth'
import { useStores } from '@/hooks/use-stores'
import { api } from '@/lib/api'
import { openStoreAccent, rememberAccent } from '@/lib/appearance-store'

/**
 * Keeps the accent equal to the member's colour on Settings › Appearance: read when a store
 * opens, after switching store, and each time the app comes back to the front.
 */
export function useAccentSync() {
  const { status } = useAuth()
  const signedIn = status === 'signedIn'
  const stores = useStores(signedIn)
  const organizationId = stores.data?.activeOrganizationId ?? null
  const appearance = useQuery({
    queryKey: ['appearance', organizationId],
    queryFn: () => api.appearance.get(),
    enabled: signedIn && organizationId !== null,
  })
  const { data, refetch } = appearance
  const canRead = signedIn && organizationId !== null

  useEffect(() => {
    if (organizationId) openStoreAccent(organizationId).catch(() => undefined)
  }, [organizationId])

  useEffect(() => {
    if (!signedIn || !data?.organizationId) return
    rememberAccent(data.organizationId, data.effective).catch(() => undefined)
  }, [signedIn, data])

  useEffect(() => {
    if (!canRead) return
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refetch().catch(() => undefined)
    })
    return () => sub.remove()
  }, [canRead, refetch])
}
