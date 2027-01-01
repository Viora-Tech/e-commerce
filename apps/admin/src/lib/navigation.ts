/**
 * The router calls a shared admin screen makes (go to a page, refresh its data, read the address).
 * Shared screens import these from here, never from `next/navigation`, so the same file runs in
 * both admins while they live side by side:
 *
 * - the Next admin (`apps/admin`) gets Next's own functions, re-exported below unchanged;
 * - the admin SPA (`apps/admin-spa`) swaps this whole module for its TanStack Router version,
 *   `apps/admin-spa/src/adapters/next-navigation.ts` (see `serverSwaps` in its vite.config.ts and
 *   the matching `paths` entry in its tsconfig.json).
 *
 * Both sides must keep the same names and call shapes; each app's typecheck checks the screens
 * against its own side. Add a name here only when the SPA adapter exports it too.
 */
export {
  notFound,
  type ReadonlyURLSearchParams,
  redirect,
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from 'next/navigation'
