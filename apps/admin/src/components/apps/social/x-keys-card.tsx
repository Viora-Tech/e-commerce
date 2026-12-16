'use client'

import { XLogo } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import NoticeBar from '@/components/layout/notice-bar'
import StatusChip from '@/components/layout/status-chip'
import SettingsRow from '@/components/settings/settings-row'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { SocialSettingsData } from './social-types'

type XKeysCardProps = {
  settings: SocialSettingsData
  /** Keys saved or removed: the page reads again. */
  onChanged: () => void
}

/**
 * X's optional automatic posting with the merchant's own developer keys (owner, 29 Nov 2026: X
 * bills the app owner per post, so the store pays X directly), inside the X card's collapsed
 * section: why, the three set-up steps with our callback URL, the Client ID and Secret (saved
 * encrypted), then Connect X once the connector exists.
 */
export default function XKeysCard({ settings, onChanged }: XKeysCardProps) {
  // Hooks
  const setup = useCopy(socialSetupContent)
  const [clientId, setClientId] = useState(settings.settings.xClientId ?? '')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  // Event handlers
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(settings.x.callbackUrl)
      toast.success(x.copied)
    } catch {
      // The URL stays on screen to copy by hand.
    }
  }
  const handleSave = async () => {
    setBusy(true)
    try {
      await api.social.saveXKeys({ clientId: clientId.trim(), clientSecret: secret.trim() })
      setSecret('')
      toast.success(x.keysSaved)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, setup.failed))
    } finally {
      setBusy(false)
    }
  }
  const handleRemove = async () => {
    setBusy(true)
    try {
      await api.social.removeXKeys()
      setClientId('')
      toast.success(x.keysRemoved)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, setup.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const x = setup.accounts.x
  const saved = settings.settings.xClientId !== null && settings.settings.xSecretSaved
  const canSave = clientId.trim().length >= 10 && secret.trim().length >= 10

  return (
    <div className="flex flex-col gap-4">
      {saved ? (
        <StatusChip tone="success" className="self-start">
          {x.keysSaved}
        </StatusChip>
      ) : null}
      <div className="flex flex-col gap-4">
        <p className="text-body text-muted-foreground">{x.why}</p>
        <div className="flex flex-col gap-2">
          <span className="text-body font-medium text-foreground">{x.stepsTitle}</span>
          <ol className="flex list-decimal flex-col gap-2 pl-5 text-body text-foreground">
            {x.steps.map((step, i) => (
              <li key={step}>
                {step}
                {i === 1 ? (
                  <span className="mt-1.5 flex flex-wrap items-center gap-2">
                    <code className="rounded-sm bg-muted px-2 py-1 text-caption break-all">
                      {settings.x.callbackUrl}
                    </code>
                    <Button size="xs" variant="outline" onClick={handleCopy}>
                      {x.copy}
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
        <div className="flex flex-col gap-1">
          <SettingsRow label={x.clientId} htmlFor="social-x-id">
            <Input
              id="social-x-id"
              autoComplete="off"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            />
          </SettingsRow>
          <SettingsRow
            label={x.clientSecret}
            description={settings.settings.xSecretSaved ? x.secretSaved : undefined}
            htmlFor="social-x-secret"
          >
            <Input
              id="social-x-secret"
              type="password"
              autoComplete="off"
              value={secret}
              placeholder={settings.settings.xSecretSaved ? '••••••••' : ''}
              onChange={(e) => setSecret(e.target.value)}
            />
          </SettingsRow>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {saved ? (
            <Button variant="ghost" onClick={() => setConfirming(true)} disabled={busy}>
              {x.removeKeys}
            </Button>
          ) : null}
          <Button variant="outline" onClick={handleSave} disabled={busy || !canSave}>
            {x.saveKeys}
          </Button>
          <Button disabled={!saved || !settings.x.connectReady}>
            <XLogo />
            {x.connect}
          </Button>
        </div>
        {settings.x.connectReady ? null : <NoticeBar>{saved ? x.soon : x.needKeys}</NoticeBar>}
        <p className="text-caption text-muted-foreground">
          {x.scopes(settings.x.scopes.join(', '))}
        </p>
      </div>
      <ConfirmDialog
        tone="destructive"
        open={confirming}
        onOpenChange={setConfirming}
        title={x.removeTitle}
        body={x.removeBody}
        confirmLabel={x.removeKeys}
        onConfirm={handleRemove}
      />
    </div>
  )
}
