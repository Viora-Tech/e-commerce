'use client'

import { useCallback, useState } from 'react'

/**
 * Which of a section type's setting groups are folded (Figma frame 59), remembered in this
 * browser per type: a merchant who folds Layout on one Product grid finds it folded on the next.
 */
const keyOf = (type: string) => `customize.folds.v1.${type}`

/** A stored value read defensively (it comes from localStorage): anything odd is "all open". */
export function parseClosedGroups(raw: string | null): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : []
  } catch {
    return []
  }
}

function read(type: string): string[] {
  try {
    return parseClosedGroups(window.localStorage.getItem(keyOf(type)))
  } catch {
    // Storage blocked, or the server's render: everything open.
    return []
  }
}

function write(type: string, closed: string[]) {
  try {
    if (closed.length > 0) window.localStorage.setItem(keyOf(type), JSON.stringify(closed))
    else window.localStorage.removeItem(keyOf(type))
  } catch {
    // Storage blocked: the choice lasts until the page closes.
  }
}

export function useClosedGroups(type: string) {
  const [byType, setByType] = useState<Record<string, string[]>>({})
  const closed = byType[type] ?? read(type)

  const set = useCallback(
    (title: string, open: boolean) => {
      setByType((all) => {
        const now = all[type] ?? read(type)
        if (now.includes(title) === !open) return all
        const next = open ? now.filter((t) => t !== title) : [...now, title]
        write(type, next)
        return { ...all, [type]: next }
      })
    },
    [type],
  )
  const open = useCallback((title: string) => set(title, true), [set])

  return { closed, set, open }
}
