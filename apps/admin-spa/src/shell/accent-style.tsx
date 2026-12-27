import { ACCENT_COOKIE, accentCss, readAccentCookie } from '@commerce/core/admin-accent'
import { useQuery } from '@tanstack/react-query'
import AccentCookieSync from '@/components/layout/accent-cookie-sync'
import { api } from '@/lib/api-client'

type AccentStyleProps = {
  /** The active store's organization; null before a store is picked. */
  organizationId: string | null
}

/** One cookie's value from `document.cookie`. */
function readCookie(name: string): string | undefined {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : undefined
}

/** The accent cookie's value for this store; undefined when unset or for another store. */
function cachedAccent(organizationId: string): string | null | undefined {
  return readAccentCookie(readCookie(ACCENT_COOKIE), organizationId)
}

/**
 * The merchant's admin accent as a style block: the Next admin's AccentStyle, in the browser.
 * The short-lived cookie answers at once; without it the accent is read from the API and the
 * cookie written back (AccentCookieSync), same as the server version.
 */
export default function AccentStyle({ organizationId }: AccentStyleProps) {
  // Hooks
  const { data } = useQuery({
    queryKey: ['appearance', organizationId],
    queryFn: () => api.appearance.get(undefined).then((r) => r.effective),
    enabled: organizationId !== null && cachedAccent(organizationId) === undefined,
  })

  // Early returns
  if (!organizationId) return null

  // Render logic
  const cached = cachedAccent(organizationId)
  const accent = cached === undefined ? data : cached
  const css = accentCss(accent)
  return (
    <>
      {css ? (
        // biome-ignore lint/security/noDangerouslySetInnerHtml: accentCss builds this only from a validated hex and derived numbers; anything else yields ''.
        <style dangerouslySetInnerHTML={{ __html: css }} />
      ) : null}
      {cached === undefined && accent !== undefined ? (
        <AccentCookieSync organizationId={organizationId} accent={accent} />
      ) : null}
    </>
  )
}
