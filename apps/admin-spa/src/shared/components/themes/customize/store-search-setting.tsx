'use client'

import { PREFERENCE_LIMITS } from '@commerce/core/preferences'
import { Input } from '@commerce/ui/shadcn/input'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { customizeStoreSettingsContent } from '@/data/customize-store-settings'
import { useCopy } from '@/hooks/use-copy'
import { FIELD_INPUT, FIELD_TEXTAREA } from '@/lib/customize-field-styles'
import { useStorePreferences } from '@/lib/use-store-preferences'
import FieldFrame from './field-frame'
import StoreSettingFailed from './store-setting-failed'
import StoreSettingSave from './store-setting-save'

/** The store's title and description in search results, in the Store settings accordion. */
export default function StoreSearchSetting() {
  // Hooks
  const all = useCopy(customizeStoreSettingsContent)
  const { form, dirty, failed, busy, patch, discard, save, retry } = useStorePreferences(all)

  // Early returns
  if (failed) return <StoreSettingFailed onRetry={retry} />
  if (!form) return <Skeleton aria-busy className="h-24 rounded-[0.625rem]" />

  // Render logic
  const copy = all.search
  return (
    <>
      <FieldFrame label={copy.seoTitle} htmlFor="store-setting-seo-title">
        <Input
          id="store-setting-seo-title"
          value={form.seo.title}
          maxLength={PREFERENCE_LIMITS.seoTitle}
          onChange={(e) => patch('seo', { title: e.target.value })}
          className={FIELD_INPUT}
        />
      </FieldFrame>
      <FieldFrame label={copy.seoDescription} htmlFor="store-setting-seo-description">
        <Textarea
          id="store-setting-seo-description"
          value={form.seo.description}
          maxLength={PREFERENCE_LIMITS.seoDescription}
          onChange={(e) => patch('seo', { description: e.target.value })}
          className={FIELD_TEXTAREA}
        />
      </FieldFrame>
      <StoreSettingSave
        dirty={dirty}
        busy={busy}
        invalid={false}
        onDiscard={discard}
        onSave={() => void save()}
      />
    </>
  )
}
