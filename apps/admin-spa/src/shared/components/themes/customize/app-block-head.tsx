'use client'

import { ExternalLink } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { blockApp } from '@/lib/customize-app-blocks'
import { useInstalledApps } from '@/lib/customize-theme-context'
import { routes } from '@/lib/routes'

type AppBlockHeadProps = {
  app: NonNullable<ReturnType<typeof blockApp>>
}

/**
 * Under an app block's name in the right panel (Figma 1307:12266): which app it comes from with
 * a link to it, and, when that app is not installed, a yellow line saying the block shows
 * nothing with "Turn on" (the app's install page). Both links open a new tab, so unsaved
 * changes stay here.
 */
export default function AppBlockHead({ app }: AppBlockHeadProps) {
  // Hooks
  const copy = useCopy(customizeContent.appBlock)
  const on = useInstalledApps().includes(app.id)

  // Render logic
  return (
    <>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="min-w-0 truncate text-muted-foreground">{copy.from(app.name)}</span>
        {on ? (
          <Button
            variant="ghost"
            size="xs"
            nativeButton={false}
            render={<Link href={routes.apps.page(app.id)} target="_blank" />}
            className="-mr-2 shrink-0"
          >
            {copy.open}
            <ExternalLink aria-hidden />
          </Button>
        ) : null}
      </div>
      {on ? null : (
        <Alert
          tone="warning"
          className="items-center px-2.5 py-2"
          action={
            <Button
              variant="ghost"
              size="xs"
              nativeButton={false}
              render={<Link href={routes.apps.install(app.id)} target="_blank" />}
              className="font-semibold"
            >
              {copy.turnOn}
            </Button>
          }
        >
          <AlertDescription className="text-xs text-foreground">
            {copy.off(app.name)}
          </AlertDescription>
        </Alert>
      )}
    </>
  )
}
