'use client'

import type { AnalyticsTargetView } from '@commerce/api'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api-client'
import type { TargetEditorSeed } from './target-types'

/* No access or offline: the dashboard simply shows no target cards. */
const fetchTargets = (): Promise<AnalyticsTargetView[]> =>
  api.analytics.targets.list().catch(() => [])

/**
 * The dashboard's targets: the saved list (loaded after the page, so the figures never wait on
 * it), which editor page is open, and whether Suggested targets is showing.
 */
export function useTargets() {
  const [list, setList] = useState<AnalyticsTargetView[]>([])
  const [seed, setSeed] = useState<TargetEditorSeed | null>(null)
  const [suggesting, setSuggesting] = useState(false)

  useEffect(() => {
    let live = true
    void fetchTargets().then((rows) => {
      if (live) setList(rows)
    })
    return () => {
      live = false
    }
  }, [])

  const reload = () => {
    void fetchTargets().then(setList)
  }

  return { list, seed, setSeed, suggesting, setSuggesting, reload }
}

export type TargetsState = ReturnType<typeof useTargets>
