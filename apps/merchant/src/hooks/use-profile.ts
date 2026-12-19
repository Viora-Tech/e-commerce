import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** The signed-in person: name, email and photo. */
export function useProfile() {
  return useQuery({ queryKey: ['account', 'profile'], queryFn: () => api.account.profile() })
}
