import { useLocation } from '@tanstack/react-router'
import { useState } from 'react'
import type { SearchParams } from '@/lib/list-query'

/**
 * The query string the page opened on, kept for the page's life: what a Next server page saw
 * as `searchParams`. List pages read their first page for it; later tab and filter changes
 * are fetched by the list itself (nuqs, shallow), so this must not follow the address.
 */
export function useOpenedSearch(): SearchParams {
  const opened = useLocation({ select: (l) => l.search as SearchParams })
  const [search] = useState(opened)
  return search
}
