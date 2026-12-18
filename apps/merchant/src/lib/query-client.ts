import { QueryClient } from '@tanstack/react-query'

/** Reads stay fresh for half a minute; a phone coming back to the app refetches on focus. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1 },
  },
})
