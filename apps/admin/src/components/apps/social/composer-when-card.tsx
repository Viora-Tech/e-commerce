'use client'

import { Input } from '@commerce/ui/shadcn/input'
import { Switch } from '@commerce/ui/shadcn/switch'
import PillTabs from '@/components/layout/pill-tabs'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { formatDateTime } from '@/lib/format-date'
import type { ComposerDraft } from './composer-state'

type ComposerWhenCardProps = {
  draft: ComposerDraft
  /** The next best time for the chosen networks. */
  best: Date
  timeZone: string
  onChange: (patch: Partial<ComposerDraft>) => void
  /** Editing: "now" is not offered (a saved post keeps a time). */
  editing: boolean
}

/** "When": now, a picked time or the best time, and whether it waits for approval. */
export default function ComposerWhenCard({
  draft,
  best,
  timeZone,
  onChange,
  editing,
}: ComposerWhenCardProps) {
  // Hooks
  const { composer: c } = useCopy(socialComposeContent)
  const locale = useLocale()

  // Render logic
  const options: { value: ComposerDraft['when']; label: string }[] = [
    ...(editing ? [] : [{ value: 'now' as const, label: c.now }]),
    { value: 'best', label: c.best },
    { value: 'later', label: c.later },
  ]

  return (
    <SettingsCard title={c.when}>
      <PillTabs
        variant="segmented"
        label={c.when}
        tabs={options}
        value={draft.when}
        onChange={(when) => onChange({ when })}
      />
      {draft.when === 'best' ? (
        <p className="text-body text-muted-foreground">
          {c.bestHelp(formatDateTime(best, locale))}
        </p>
      ) : null}
      {draft.when === 'later' ? (
        <Input
          type="datetime-local"
          aria-label={c.date}
          value={draft.at}
          onChange={(e) => onChange({ at: e.target.value })}
          className="max-w-[16rem]"
        />
      ) : null}
      <p className="text-caption text-muted-foreground">{c.inZone(timeZone)}</p>
      {editing ? null : (
        <SettingsRow
          label={c.approveFirst}
          description={c.approveFirstHelp}
          htmlFor="social-approve"
        >
          <Switch
            id="social-approve"
            checked={draft.approveFirst}
            onCheckedChange={(approveFirst) => onChange({ approveFirst })}
          />
        </SettingsRow>
      )}
    </SettingsCard>
  )
}
