'use client'

import { TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { appsPagesContent } from '@/data/apps-pages'
import { installedAppsContent } from '@/data/installed-apps'
import { useCopy } from '@/hooks/use-copy'
import { connectHref, namesSentence, openHref } from '@/lib/app-access'
import type { AppSummary } from '@/lib/app-summary'

type AppsAttentionBannerProps = {
  /** Installed apps that need setup or report a problem; nothing shows when empty. */
  apps: AppSummary[]
}

/**
 * Shopify's yellow banner over the Apps list ("Flow is not compatible…"): the apps that cannot do
 * their job right now, with the way into the first one. Replaces the status pills strip.
 */
export default function AppsAttentionBanner({ apps }: AppsAttentionBannerProps) {
  // Hooks
  const copy = useCopy(appsPagesContent)
  const installed = useCopy(installedAppsContent)

  // Early returns
  const first = apps[0]
  if (!first) return null

  // Render logic
  const href =
    first.status === 'needsSetup' ? connectHref(first) : (openHref(first) ?? connectHref(first))
  return (
    <Alert
      tone="warning"
      action={
        href ? (
          <Button size="sm" variant="outline" nativeButton={false} render={<Link href={href} />}>
            {copy.list.attention.action(first.name)}
          </Button>
        ) : undefined
      }
    >
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>
        {copy.list.attention.title(
          namesSentence(
            apps.map((a) => a.name),
            installed,
          ),
          apps.length,
        )}
      </AlertTitle>
      <AlertDescription>{copy.list.attention.body}</AlertDescription>
    </Alert>
  )
}
