'use client'

import { createContext, use } from 'react'
import type { CardArticle } from '../../types'

/** The post a card's pieces read: one of the Posts block's, or a stand-in in the editor. */
export type ShownPost = Pick<
  CardArticle,
  'href' | 'title' | 'excerpt' | 'blogTitle' | 'dateLabel'
> & {
  /** Its place in a series ("01"), from its tags; blank outside one. */
  number: string
}

export const PostScopeContext = createContext<ShownPost | null>(null)

export function usePost(): ShownPost | null {
  return use(PostScopeContext)
}
