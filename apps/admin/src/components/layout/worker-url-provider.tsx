'use client'

import type { ReactNode } from 'react'
import { WorkerUrlContext } from '@/hooks/use-worker-url'

type WorkerUrlProviderProps = {
  url: string
  children: ReactNode
}

/** Hands the server's worker address to the client pages below (see `useWorkerUrl`). */
export default function WorkerUrlProvider({ url, children }: WorkerUrlProviderProps) {
  return <WorkerUrlContext value={url}>{children}</WorkerUrlContext>
}
