'use client'

import { PREFERENCE_LIMITS } from '@commerce/core/preferences'
import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { Switch } from '@commerce/ui/shadcn/switch'
import { customizeStoreSettingsContent } from '@/data/customize-store-settings'
import { useCopy } from '@/hooks/use-copy'
import { FIELD_INPUT } from '@/lib/customize-field-styles'
import { useStorePreferences } from '@/lib/use-store-preferences'
import FieldFrame from './field-frame'
import StoreSettingFailed from './store-setting-failed'
import StoreSettingSave from './store-setting-save'

/**
 * The password page in the Store settings accordion: the lock, the password it asks for (only
 * while it is on) and the message shoppers read. Online store › Preferences has the same.
 */
export default function StorePasswordSetting() {
  // Hooks
  const all = useCopy(customizeStoreSettingsContent)
  const { form, dirty, failed, busy, patch, discard, save, retry } = useStorePreferences(all)

  // Early returns
  if (failed) return <StoreSettingFailed onRetry={retry} />
  if (!form) return <Skeleton aria-busy className="h-24 rounded-[0.625rem]" />

  // Render logic
  const copy = all.password
  const { enabled, password, message } = form.password
  const short = enabled && password.trim().length < PREFERENCE_LIMITS.passwordMin
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="store-setting-lock" className="flex min-w-0 flex-col">
          <span className="text-caption leading-[1.1875rem] font-normal text-foreground">
            {copy.lock}
          </span>
          <span className="text-micro leading-4 text-muted-foreground">{copy.lockHelp}</span>
        </label>
        <Switch
          id="store-setting-lock"
          checked={enabled}
          onCheckedChange={(on) => patch('password', { enabled: on })}
        />
      </div>
      {enabled ? (
        <FieldFrame label={copy.password} htmlFor="store-setting-password">
          <Input
            id="store-setting-password"
            value={password}
            maxLength={PREFERENCE_LIMITS.password}
            autoComplete="off"
            onChange={(e) => patch('password', { password: e.target.value })}
            aria-invalid={short || undefined}
            aria-describedby="store-setting-password-help"
            className={FIELD_INPUT}
          />
          <p
            id="store-setting-password-help"
            className={cn('text-xs', short ? 'text-danger' : 'text-muted-foreground')}
          >
            {copy.passwordHelp}
          </p>
        </FieldFrame>
      ) : null}
      <FieldFrame label={copy.message} htmlFor="store-setting-message">
        <Input
          id="store-setting-message"
          value={message}
          maxLength={PREFERENCE_LIMITS.message}
          placeholder={copy.messageHint}
          onChange={(e) => patch('password', { message: e.target.value })}
          className={FIELD_INPUT}
        />
      </FieldFrame>
      <StoreSettingSave
        dirty={dirty}
        busy={busy}
        invalid={short}
        onDiscard={discard}
        onSave={() => void save()}
      />
    </>
  )
}
