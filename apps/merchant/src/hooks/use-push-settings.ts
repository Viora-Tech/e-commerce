import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { queryClient } from '@/lib/query-client'

export const PUSH_SETTINGS_KEY = ['mobileAuth', 'pushSettings'] as const

export type PushSettings = Awaited<ReturnType<typeof api.mobileAuth.pushSettings>>
export type PushSettingsInput = Omit<PushSettings, 'registered'>

/** This phone's Order alerts, Sound and Only orders above (saved per signed-in phone). */
export function usePushSettings(enabled = true) {
  return useQuery({
    queryKey: PUSH_SETTINGS_KEY,
    queryFn: () => api.mobileAuth.pushSettings(),
    enabled,
  })
}

/** Saves the switches; the screen shows the new value at once and goes back if the save fails. */
export function useSavePushSettings() {
  return useMutation({
    mutationFn: (input: PushSettingsInput) => api.mobileAuth.savePushSettings(input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: PUSH_SETTINGS_KEY })
      const before = queryClient.getQueryData<PushSettings>(PUSH_SETTINGS_KEY)
      if (before) queryClient.setQueryData<PushSettings>(PUSH_SETTINGS_KEY, { ...before, ...input })
      return { before }
    },
    onError: (_err, _input, context) => {
      if (context?.before) queryClient.setQueryData(PUSH_SETTINGS_KEY, context.before)
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(PUSH_SETTINGS_KEY, saved)
    },
  })
}
