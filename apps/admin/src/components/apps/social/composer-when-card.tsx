'use client'

import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import DateField from '@/components/fields/date-field'
import PillTabs from '@/components/layout/pill-tabs'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { formatDateTime } from '@/lib/format-date'
import { type ComposerDraft, toLocalInput } from './composer-state'
import HelpTip from './help-tip'
import { COMPOSER_CARD } from './social-types'

type ComposerWhenCardProps = {
  draft: ComposerDraft
  /** The next best time for the chosen networks. */
  best: Date
  timeZone: string
  onChange: (patch: Partial<ComposerDraft>) => void
  /** Editing: "now" is not offered (a saved post keeps a time). */
  editing: boolean
}

type WhenCopy = (typeof socialComposeContent)['composer']

/** "today 8:00 pm", "tomorrow 9:30 am", or the full date and time further out. */
function bestLabel(best: Date, locale: 'en' | 'hi', c: WhenCopy, now = new Date()) {
  const days = Math.round(
    (new Date(best).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000,
  )
  const time = new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(best)
  if (days === 0) return c.today(time)
  if (days === 1) return c.tomorrow(time)
  return formatDateTime(best, locale)
}

/**
 * "When": now, the best time (its next slot on the same line) or a picked time; the time zone
 * sits in a tooltip and "Approve before it goes out" behind More options.
 */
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
  const [more, setMore] = useState(draft.approveFirst)

  // Render logic
  const options: { value: ComposerDraft['when']; label: string }[] = [
    ...(editing ? [] : [{ value: 'now' as const, label: c.now }]),
    { value: 'best', label: c.best },
    { value: 'later', label: c.later },
  ]

  return (
    <SettingsCard title={c.when} className={COMPOSER_CARD} bodyClassName="gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <PillTabs
          variant="segmented"
          label={c.when}
          tabs={options}
          value={draft.when}
          onChange={(when) => onChange({ when })}
        />
        {draft.when === 'best' ? (
          <span className="text-body text-muted-foreground">
            {c.bestHelp(bestLabel(best, locale, c))}
          </span>
        ) : null}
        {draft.when === 'later' ? (
          <DateField
            mode="datetime"
            aria-label={c.date}
            value={draft.at}
            min={toLocalInput(new Date()).slice(0, 10)}
            onChange={(at) => onChange({ at })}
            className="max-w-[16rem]"
          />
        ) : null}
        {draft.when === 'now' ? null : <HelpTip help={c.inZone(timeZone)} label={c.zoneAbout} />}
      </div>
      {editing ? null : (
        <Collapsible open={more} onOpenChange={setMore} className="flex flex-col gap-3">
          <CollapsibleTrigger className="inline-flex w-fit items-center gap-1 text-body text-link underline-offset-2 hover:underline">
            {more ? c.fewerOptions : c.moreOptions}
            <ChevronDown
              aria-hidden
              className={cn('size-3.5 transition-transform duration-200', more && 'rotate-180')}
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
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
          </CollapsibleContent>
        </Collapsible>
      )}
    </SettingsCard>
  )
}
