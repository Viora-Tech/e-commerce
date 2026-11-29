'use client'

import { FacebookLogo } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { runBusinessLogin } from '@/lib/facebook-sdk'

type MetaConnectButtonProps = {
  /** From `social.connectInfo`; null hides the button (the platform has no config yet). */
  connect: { appId: string; configId: string; version: string }
  /** Accounts were saved: the page reads again. */
  onConnected: () => void
  /** Words on the button; defaults to "Connect Instagram and Facebook". */
  label?: string
}

/** Opens Facebook Login for Business, then hands the code to `social.connect`. */
export default function MetaConnectButton({ connect, onConnected, label }: MetaConnectButtonProps) {
  // Hooks
  const { accounts: copy, failed } = useCopy(socialSetupContent)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleConnect = async () => {
    setBusy(true)
    try {
      const r = await runBusinessLogin(connect)
      if (r.kind === 'cancelled') {
        toast.info(copy.meta.cancelled)
        return
      }
      if (r.kind === 'error') {
        toast.error(copy.meta.popupFailed)
        return
      }
      const saved = await api.social.connect({ code: r.code })
      for (const note of saved.notes) toast.info(note.message)
      toast.success(copy.meta.done(saved.accounts.length))
      onConnected()
    } catch (err) {
      toast.error(errorText(err, failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  return (
    <Button onClick={handleConnect} disabled={busy}>
      <FacebookLogo />
      {busy ? copy.meta.connecting : (label ?? copy.meta.connect)}
    </Button>
  )
}
