'use client'

import type { ReactNode } from 'react'
import { PostScopeContext, type ShownPost } from './post-scope'

type KitPostProviderProps = {
  post: ShownPost
  children: ReactNode
}

/** Hands a card's post to the blocks inside it. */
export default function KitPostProvider({ post, children }: KitPostProviderProps) {
  return <PostScopeContext value={post}>{children}</PostScopeContext>
}
