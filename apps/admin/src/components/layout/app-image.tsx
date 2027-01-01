import NextImage from 'next/image'
import type { ComponentProps } from 'react'

type AppImageProps = ComponentProps<typeof NextImage>

/**
 * Every shared admin picture goes through here instead of `next/image`, so the same screen runs
 * in both admins while they live side by side:
 *
 * - the Next admin renders Next's own `Image`, unchanged;
 * - the admin SPA swaps this whole file for its plain lazy `<img>`,
 *   `apps/admin-spa/src/adapters/next-image.tsx` (see `serverSwaps` in its vite.config.ts and the
 *   matching `paths` entry in its tsconfig.json).
 */
export default function AppImage(props: AppImageProps) {
  // Render logic
  return <NextImage {...props} />
}
