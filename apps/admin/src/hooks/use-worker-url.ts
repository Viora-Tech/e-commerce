'use client'

import { createContext, useContext } from 'react'

/**
 * SOURCE OF TRUTH KEYWORDS: WorkerUrlContext, useWorkerUrl
 * WHAT:  The worker's public address (`https://api…`) for the webhook addresses shown to merchants.
 * WHY:   The admin layout reads it from the running server (`workerPublicUrl`). Reading
 *        `process.env.NEXT_PUBLIC_WORKER_URL` in a client component bakes in the build's value,
 *        and a build without it showed merchants a localhost address on the live shop.
 * WHERE: Every app page that shows a webhook address. The default is for tests only.
 */
export const WorkerUrlContext = createContext('http://localhost:4100')

export const useWorkerUrl = () => useContext(WorkerUrlContext)
