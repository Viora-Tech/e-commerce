'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import Link from '@/components/layout/link'
import { whatsappAppContent } from '@/data/whatsapp-app'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { usePathname } from '@/lib/navigation'
import { routes } from '@/lib/routes'

/**
 * The app bar's "Connect WhatsApp" (Figma 928:11811), on every other WhatsApp page while the
 * store's WhatsApp is not connected; it opens Settings, where Embedded Signup and the fields live.
 */
export default function WhatsappConnectHeaderButton() {
  // Hooks
  const copy = useCopy(whatsappAppContent)
  const pathname = usePathname()
  const [connected, setConnected] = useState<boolean | undefined>(undefined)

  // Re-read on every navigation, so connecting updates it at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger
  useEffect(() => {
    api.platformApps
      .whatsappSetup()
      .then((r) => setConnected(r.connected))
      .catch(() => setConnected(undefined))
  }, [pathname])

  // Derived
  const settingsHref = routes.apps.settings('whatsapp')
  const onConnectPage = pathname === settingsHref || pathname === routes.apps.connect('whatsapp')

  // Early returns
  if (connected !== false || onConnectPage) return null

  return (
    <Button variant="outline" nativeButton={false} render={<Link href={settingsHref} />}>
      {copy.connectAction}
    </Button>
  )
}
