'use client'

import {
  PREFERENCE_LIMITS,
  type StorePreferences,
  StorePreferencesSchema,
} from '@commerce/core/preferences'
import { Store } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import SwitchRow from '@/components/fields/switch-row'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import SaveBar from '@/components/layout/save-bar'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { ownEditorContent } from '@/data/own-editor'
import { preferencesContent } from '@/data/preferences'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import HonoProductCard from './hono-product-card'
import LowestPriceCard from './lowest-price-card'
import PreferencesRelated from './preferences-related'
import PreferencesSection from './preferences-section'
import PreferencesTracking from './preferences-tracking'
import ProductFeedCard from './product-feed-card'
import SocialImageField from './social-image-field'
import TextSetting from './text-setting'

/** The verification fields, in the order the card lists them. */
const VERIFICATION_FIELDS = ['google', 'bing', 'meta', 'pinterest'] as const

/** The inner box Shopify draws around a group of switches inside a card. */
const INNER_BOX = 'flex flex-col gap-3 rounded-lg border border-border p-3'

type PreferencesFormProps = {
  initial: StorePreferences
  /** The storefront's address, for the share card. */
  storefrontOrigin: string
  /** The store's name, which the storefront uses while the home page title is blank. */
  storeName: string
  /**
   * The owner's preview token for the faster product pages (`delivery.honoProduct`); null for
   * anyone else, who does not see that card (the API keeps the switch as stored for them too).
   */
  honoPreviewToken: string | null
}

type Errors = Partial<Record<string, string>>

/** Zod issues keyed by dotted path, e.g. `tracking.ga4`. */
function validate(form: StorePreferences): Errors {
  const r = StorePreferencesSchema.safeParse(form)
  if (r.success) return {}
  return Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]))
}

/**
 * Online Store › Preferences, as Shopify's: the slim "‹ Online Store / Preferences" bar, one
 * centred column with Store access, Social sharing image and SEO (with our search engine
 * switches in Shopify's inner box), Spam protection and the Save button; then our own settings
 * below the rule (storefront speed, product feeds, sale prices, site verification, consent, tags, links).
 */
export default function PreferencesForm({
  initial,
  storefrontOrigin,
  storeName,
  honoPreviewToken,
}: PreferencesFormProps) {
  // Hooks
  const copy = useCopy(preferencesContent)
  const editorCopy = useCopy(ownEditorContent.preference)
  const [form, setForm] = useState(initial)
  const [saved, setSaved] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [attempted, setAttempted] = useState(false)

  // Helpers
  const patch = <K extends keyof StorePreferences>(key: K, p: Partial<StorePreferences[K]>) =>
    setForm((f) => ({ ...f, [key]: { ...f[key], ...p } }))

  // Event handlers
  const handleSave = async () => {
    setAttempted(true)
    if (Object.keys(validate(form)).length) return
    setBusy(true)
    try {
      const next = await api.store.updatePreferences(form)
      setForm(next)
      setSaved(next)
      setAttempted(false)
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = () => {
    setForm(saved)
    setAttempted(false)
  }

  // Render logic
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)
  const errors = attempted ? validate(form) : {}
  const host = storefrontOrigin.replace(/^https?:\/\//, '')

  return (
    <PageBody>
      <SaveBar
        open={dirty}
        message={copy.unsaved}
        saveLabel={copy.save}
        discardLabel={copy.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy}
      />
      <MarketsTopBar
        section={{ label: copy.section, href: routes.onlineStore.themes(), icon: Store }}
        back={routes.onlineStore.themes()}
        current={copy.title}
      />
      <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-6">
        <PreferencesSection id="password" title={copy.password.heading}>
          <div className={INNER_BOX}>
            <SwitchRow
              id="password-enabled"
              label={copy.password.enabled}
              description={copy.password.enabledHelp}
              checked={form.password.enabled}
              onChange={(enabled) => patch('password', { enabled })}
            />
            {form.password.enabled ? (
              <div className="flex flex-col gap-4 rounded-md bg-muted p-3">
                <TextSetting
                  id="store-password"
                  label={copy.password.password}
                  value={form.password.password}
                  maxLength={PREFERENCE_LIMITS.password}
                  onChange={(password) => patch('password', { password })}
                  help={copy.password.passwordHelp}
                  error={errors['password.password']}
                />
                <TextSetting
                  id="store-password-message"
                  label={copy.password.message}
                  value={form.password.message}
                  maxLength={PREFERENCE_LIMITS.message}
                  multiline
                  onChange={(message) => patch('password', { message })}
                  help={copy.password.messageHelp}
                />
              </div>
            ) : null}
          </div>
        </PreferencesSection>

        <PreferencesSection title={copy.seo.heading}>
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.75fr)]">
            <SocialImageField
              value={form.seo.image}
              onChange={(image) => patch('seo', { image })}
              host={host}
              title={form.seo.title || storeName || host}
              storeName={storeName}
            />
            <div className="flex min-w-0 flex-col gap-4">
              <TextSetting
                id="seo-title"
                label={copy.seo.title}
                value={form.seo.title}
                placeholder={storeName || host}
                maxLength={PREFERENCE_LIMITS.seoTitle}
                onChange={(title) => patch('seo', { title })}
                help={copy.seo.titleHelp}
                error={errors['seo.title']}
              />
              <TextSetting
                id="seo-description"
                label={copy.seo.description}
                value={form.seo.description}
                placeholder={copy.seo.descriptionPlaceholder}
                maxLength={PREFERENCE_LIMITS.seoDescription}
                multiline
                onChange={(description) => patch('seo', { description })}
                error={errors['seo.description']}
              />
              {form.seo.image ? (
                <TextSetting
                  id="seo-image-alt"
                  label={copy.social.alt}
                  value={form.seo.imageAlt}
                  maxLength={PREFERENCE_LIMITS.imageAlt}
                  onChange={(imageAlt) => patch('seo', { imageAlt })}
                  help={copy.social.altHelp}
                />
              ) : null}
            </div>
          </div>
          <div className={INNER_BOX}>
            {form.password.enabled ? (
              <Alert tone="info">
                <AlertDescription className="text-caption">{copy.indexing.locked}</AlertDescription>
              </Alert>
            ) : null}
            <SwitchRow
              id="indexing-search"
              label={copy.indexing.search}
              description={copy.indexing.searchHelp}
              checked={form.indexing.searchEngines}
              onChange={(searchEngines) => patch('indexing', { searchEngines })}
              divided
            />
            <SwitchRow
              id="indexing-ai"
              label={copy.indexing.ai}
              description={
                form.indexing.searchEngines ? copy.indexing.aiHelp : copy.indexing.aiNeedsSearch
              }
              checked={form.indexing.searchEngines && form.indexing.aiCrawlers}
              disabled={!form.indexing.searchEngines}
              onChange={(aiCrawlers) => patch('indexing', { aiCrawlers })}
              divided
            />
          </div>
        </PreferencesSection>

        <PreferencesSection title={copy.spam.heading}>
          <p className="text-body text-muted-foreground">{copy.spam.body}</p>
        </PreferencesSection>

        <div className="flex justify-end">
          <Button disabled={!dirty || busy} loading={busy} onClick={handleSave}>
            {copy.save}
          </Button>
        </div>
        <hr className="border-border" />

        <PreferencesSection title={copy.delivery.heading} description={copy.delivery.body}>
          <SwitchRow
            id="delivery-plain-html"
            label={copy.delivery.plainHtml}
            description={copy.delivery.plainHtmlHelp}
            checked={form.delivery.plainHtml}
            onChange={(plainHtml) => patch('delivery', { plainHtml })}
          />
        </PreferencesSection>

        <PreferencesSection title={editorCopy.heading} description={editorCopy.body}>
          <SwitchRow
            id="editor-own"
            label={editorCopy.own}
            description={editorCopy.ownHelp}
            checked={form.editor.engine === 'own'}
            onChange={(on) => patch('editor', { engine: on ? 'own' : 'puck' })}
          />
        </PreferencesSection>

        {honoPreviewToken ? (
          <HonoProductCard
            checked={form.delivery.honoProduct}
            onChange={(honoProduct) => patch('delivery', { honoProduct })}
            previewHref={`${storefrontOrigin}/?hono=${encodeURIComponent(honoPreviewToken)}`}
            stopHref={`${storefrontOrigin}/?hono=clear`}
          />
        ) : null}

        <ProductFeedCard
          checked={form.feeds.products}
          saved={saved.feeds.products}
          onChange={(products) => patch('feeds', { products })}
          storefrontOrigin={storefrontOrigin}
        />

        <LowestPriceCard
          checked={form.pricing.lowestPrice30Days}
          onChange={(lowestPrice30Days) => patch('pricing', { lowestPrice30Days })}
        />

        <PreferencesSection
          title={copy.verification.heading}
          description={copy.verification.body}
          className="gap-5"
        >
          {VERIFICATION_FIELDS.map((key) => (
            <TextSetting
              key={key}
              id={`verification-${key}`}
              label={copy.verification[key]}
              value={form.verification[key]}
              placeholder={copy.verification.placeholder}
              onChange={(v) => patch('verification', { [key]: v })}
              help={copy.verification[`${key}Help`]}
              error={errors[`verification.${key}`]}
            />
          ))}
        </PreferencesSection>

        <PreferencesSection title={copy.privacy.heading} description={copy.privacy.body}>
          <Button
            variant="outline"
            className="self-start"
            render={<Link href="/settings/privacy?open=banner" />}
            nativeButton={false}
          >
            {copy.privacy.link}
          </Button>
        </PreferencesSection>

        <PreferencesTracking
          tracking={form.tracking}
          errors={errors}
          onChange={(p) => patch('tracking', p)}
        />

        <PreferencesRelated />
      </div>
    </PageBody>
  )
}
