import NextLink from 'next/link'
import type { ComponentProps } from 'react'

type LinkProps = ComponentProps<typeof NextLink>

/**
 * Every admin link goes through here instead of `next/link`. Prefetching is off by default:
 * a visible link otherwise makes the server render its page in the background (one list page
 * fired ~50 such renders), and the admin server is small. Pass `prefetch` to opt back in: the
 * sidebar's own rows pass `prefetch="auto"` (Next's default), as they are few and always visible.
 */
export default function Link({ prefetch = false, ...props }: LinkProps) {
  // Render logic
  return <NextLink prefetch={prefetch} {...props} />
}
