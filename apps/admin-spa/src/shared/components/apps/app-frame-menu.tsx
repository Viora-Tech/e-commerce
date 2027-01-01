'use client'

import { AppWindow, Pin, PinOff, Settings, Trash2 } from '@commerce/ui/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { appsContent } from '@/data/apps'
import { appsPagesContent } from '@/data/apps-pages'
import { useAppPin } from '@/hooks/use-app-pin'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'

type AppFrameMenuProps = {
  appId: string
  name: string
  /** The app's own settings page; the item hides when the app has none. */
  settingsHref?: string | undefined
}

/**
 * The "…" at the right of an app's top bar (Shopify's embedded-app frame): Manage app (its
 * details on the Apps list), Settings, Pin to sidebar or Unpin, and Uninstall with a confirm.
 */
export default function AppFrameMenu({ appId, name, settingsHref }: AppFrameMenuProps) {
  // Hooks
  const copy = useCopy(appsPagesContent)
  const apps = useCopy(appsContent)
  const router = useRouter()
  const { pinned, toggle } = useAppPin(appId)
  const [asking, setAsking] = useState(false)

  // Event handlers
  const handleTogglePin = () => {
    toggle()
    toast.success(pinned ? copy.menu.unpinned(name) : copy.menu.pinned(name))
  }

  const handleUninstall = async () => {
    try {
      await api.apps.uninstall({ id: appId })
      toast.success(apps.uninstalledToast(name))
      router.push(routes.apps.list())
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, apps.actionFailed))
      throw err
    }
  }

  // Render logic
  return (
    <>
      <ActionMenu
        label={copy.frame.menu(name)}
        trigger="kebab"
        size="md"
        items={[
          { label: copy.menu.manage, icon: AppWindow, href: routes.apps.details(appId) },
          {
            label: copy.frame.settings,
            icon: Settings,
            href: settingsHref,
            hidden: !settingsHref,
          },
          {
            label: pinned ? copy.menu.unpin : copy.menu.pin,
            icon: pinned ? PinOff : Pin,
            onSelect: handleTogglePin,
            hidden: pinned === null,
          },
          {
            label: copy.frame.uninstall,
            icon: Trash2,
            destructive: true,
            onSelect: () => setAsking(true),
          },
        ]}
      />
      <ConfirmDialog
        tone="destructive"
        open={asking}
        onOpenChange={setAsking}
        title={apps.confirmUninstall.title(name)}
        body={apps.confirmUninstall.body}
        confirmLabel={apps.confirmUninstall.confirm}
        cancelLabel={apps.confirmUninstall.cancel}
        onConfirm={handleUninstall}
      />
    </>
  )
}
