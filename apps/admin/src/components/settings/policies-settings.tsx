'use client'

import type { PolicySettings, StorePolicy } from '@commerce/core'
import { REQUIRED_POLICY_TYPES } from '@commerce/core/policies'
import { Building2, InfoIcon, RotateCcw, UserCog } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import StatusChip from '@/components/layout/status-chip'
import PaymentsSection from '@/components/payments/payments-section'
import { SETTINGS_SKELETON_ROWS } from '@/components/settings/settings-skeleton-rows'
import { policiesContent } from '@/data/policies'
import { settingsContent } from '@/data/settings'
import { settingsRowsContent } from '@/data/settings-rows'
import { useCopy } from '@/hooks/use-copy'
import { useSetupNext } from '@/hooks/use-setup-next'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDate } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import SettingsCard from './settings-card'
import SettingsDrill from './settings-drill'
import SettingsDrillPanel from './settings-drill-panel'
import SettingsLinkRow from './settings-link-row'
import SettingsList from './settings-list'
import SettingsSectionsHome from './settings-sections-home'
import SettingsTextRow from './settings-text-row'

type PolicyRowProps = {
  policy: StorePolicy
}

type Officer = PolicySettings['grievanceOfficer']

/**
 * Settings → Policies, Shopify-style (#147): rows for the five policies, the business name every
 * policy prints and the grievance officer, each opening in place (`?open=`).
 */
export default function PoliciesSettings() {
  // Hooks
  const copy = useCopy(policiesContent)
  const settingsCopy = useCopy(settingsContent)
  const rowsCopy = useCopy(settingsRowsContent)
  const announceSetup = useSetupNext()
  const [policies, setPolicies] = useState<StorePolicy[] | null>(null)
  const [form, setForm] = useState<PolicySettings | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    api.policies
      .list()
      .then((r) => {
        setPolicies(r.policies)
        setForm(r.settings)
        setSaved(JSON.stringify(r.settings))
      })
      .catch(() => setFailed(true))
  }, [])

  // Helpers
  const patchOfficer = (key: keyof Officer, value: string) =>
    setForm((f) => (f ? { ...f, grievanceOfficer: { ...f.grievanceOfficer, [key]: value } } : f))

  // Event handlers
  const handleSave = async () => {
    if (!form) return
    setBusy(true)
    try {
      const next = await api.policies.saveSettings(form)
      setForm(next)
      setSaved(JSON.stringify(next))
      toast.success(copy.saved)
      void announceSetup('policies')
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = () => {
    if (saved) setForm(JSON.parse(saved) as PolicySettings)
  }

  // Early returns
  if (failed) {
    return <p className="text-body text-muted-foreground">{copy.list.loadFailed}</p>
  }

  // Render logic
  const officerFields: { key: keyof Officer; type: string; placeholder?: string }[] = [
    { key: 'name', type: 'text' },
    { key: 'designation', type: 'text', placeholder: copy.grievance.designationPlaceholder },
    { key: 'email', type: 'email' },
    { key: 'phone', type: 'tel' },
  ]
  const dirty = form !== null && saved !== null && JSON.stringify(form) !== saved
  const r = rowsCopy.policies
  const rows =
    policies && form
      ? [
          {
            id: 'policies',
            title: r.list,
            value: r.published(
              policies.filter((p) => p.pageId !== null && p.published).length,
              policies.length,
            ),
          },
          {
            id: 'business',
            title: r.business,
            value: form.legalName || rowsCopy.notSet,
            help: copy.business.help,
          },
          {
            id: 'grievance',
            title: r.grievance,
            value: form.grievanceOfficer.name || rowsCopy.notSet,
            help: copy.grievance.help,
          },
        ]
      : []

  const disclaimer = (
    <Alert>
      <InfoIcon aria-hidden="true" />
      <AlertTitle>{copy.disclaimer.title}</AlertTitle>
      <AlertDescription>{copy.disclaimer.body}</AlertDescription>
    </Alert>
  )

  const value: Record<string, string> = Object.fromEntries(rows.map((row) => [row.id, row.value]))
  const home = policies ? (
    <div className="flex flex-col gap-6">
      <SettingsSectionsHome
        sections={[
          {
            id: 'policies-returns',
            heading: r.returnsHeading,
            description: r.returnsHeadingHint,
            rows: [
              {
                id: 'returns',
                icon: <RotateCcw />,
                title: r.returnsRow,
                hint: r.returnsHint,
                href: routes.settings.returns(),
              },
            ],
          },
        ]}
      />
      <PaymentsSection id="policies-written" heading={r.writtenHeading} description={r.writtenHint}>
        {policies.map((p) => (
          <PolicyRow key={p.type} policy={p} />
        ))}
      </PaymentsSection>
      <SettingsSectionsHome
        sections={[
          {
            id: 'policies-details',
            heading: r.detailsHeading,
            rows: [
              {
                id: 'business',
                icon: <Building2 />,
                title: r.business,
                hint: r.businessHint,
                value: value.business,
              },
              {
                id: 'grievance',
                icon: <UserCog />,
                title: r.grievance,
                hint: r.grievanceHint,
                value: value.grievance,
              },
            ],
          },
        ]}
      />
      {disclaimer}
    </div>
  ) : null

  return (
    <div className="flex flex-col gap-4">
      <SaveBar
        open={dirty}
        message={settingsCopy.general.unsaved}
        saveLabel={copy.save}
        discardLabel={settingsCopy.general.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy}
      />
      {!policies || !form ? (
        <>
          <PageHeader title={copy.title} subtitle={copy.subtitle} />
          {disclaimer}
          <SectionPageSkeleton header={false} rows={SETTINGS_SKELETON_ROWS.policies} />
        </>
      ) : (
        <SettingsDrill
          rows={rows}
          backLabel={r.back}
          header={{
            title: copy.title,
            subtitle: copy.subtitle,
          }}
          home={home}
        >
          <SettingsDrillPanel id="policies">
            <SettingsList>
              {policies.map((p) => (
                <PolicyRow key={p.type} policy={p} />
              ))}
            </SettingsList>
          </SettingsDrillPanel>

          <SettingsDrillPanel id="business">
            <SettingsCard
              footer={
                <Button
                  variant="outline"
                  render={<Link href={routes.settings.store()} />}
                  nativeButton={false}
                >
                  {copy.business.generalLink}
                </Button>
              }
            >
              <SettingsTextRow
                id="policy-legal-name"
                label={copy.business.legalName}
                description={copy.business.legalNameHint}
                value={form.legalName}
                onChange={(legalName) => setForm({ ...form, legalName })}
              />
            </SettingsCard>
          </SettingsDrillPanel>

          <SettingsDrillPanel id="grievance">
            <SettingsCard id="grievance-officer">
              {officerFields.map((f) => (
                <SettingsTextRow
                  key={f.key}
                  id={`grievance-${f.key}`}
                  type={f.type}
                  label={copy.grievance[f.key]}
                  value={form.grievanceOfficer[f.key]}
                  onChange={(v) => patchOfficer(f.key, v)}
                />
              ))}
              <p className="mt-3 text-caption text-muted-foreground">{copy.grievance.shownIn}</p>
            </SettingsCard>
          </SettingsDrillPanel>
        </SettingsDrill>
      )}
    </div>
  )
}

/* One policy: its name, whether shoppers can see it, when it last changed, and the next step. */
function PolicyRow({ policy }: PolicyRowProps) {
  const copy = useCopy(policiesContent)
  const created = policy.pageId !== null
  const status = !created ? 'missing' : policy.published ? 'published' : 'draft'
  const variant = status === 'published' ? 'success' : status === 'draft' ? 'neutral' : 'attention'
  const href = `/settings/policies/${policy.type}${created ? '' : '?template=1'}`
  return (
    <li>
      <SettingsLinkRow
        href={href}
        title={
          <>
            <span>{copy.names[policy.type]}</span>
            <StatusChip tone={variant}>{copy.list.status[status]}</StatusChip>
            {REQUIRED_POLICY_TYPES.includes(policy.type) && status !== 'published' ? (
              <StatusChip variant="outline" dot={false}>
                {copy.list.required}
              </StatusChip>
            ) : null}
          </>
        }
        description={
          policy.updatedAt
            ? copy.list.updated(formatDate(policy.updatedAt))
            : copy.hints[policy.type]
        }
        value={created ? copy.list.edit : copy.list.create}
      />
    </li>
  )
}
