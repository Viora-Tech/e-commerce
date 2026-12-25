'use client'

import type { RecapStory } from '@commerce/core/recap'
import { RadioGroup } from '@commerce/ui/shadcn/radio-group'
import { useState } from 'react'
import SelectField from '@/components/apps/back-in-stock/select-field'
import RadioOption from '@/components/fields/radio-option'
import { yearRecapContent } from '@/data/year-recap'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import PreviewThumb from './preview-thumb'
import RecapSection from './recap-section'

type PreviewCardProps = {
  /** Changes after each save, so the preview reloads with the saved settings. */
  version: number
  onUrl: (url: string | null) => void
}

type Preview = { sample: boolean; story: RecapStory; url: string }

/** "Preview": pick a customer (or a type), see the slides they would get. Shows the saved settings. */
export default function PreviewCard({ version, onUrl }: PreviewCardProps) {
  // Hooks
  const { preview: copy } = useCopy(yearRecapContent)
  const [customerId, setCustomerId] = useState<string>('')
  const [kind, setKind] = useState<'full' | 'one'>('full')
  const customers = useLoad(() => api.yearRecap.sampleCustomers(), [version])
  const preview = useLoad(async (): Promise<Preview> => {
    const p = await api.yearRecap.preview({ customerId: customerId || null, kind })
    onUrl(p.url)
    return p
  }, [customerId, kind, version])

  // Render logic
  const options = [
    { value: '', label: copy.sampleType },
    ...(customers.data ?? []).map((c) => ({
      value: c.id,
      label: copy.customerOption(c.name ?? copy.noName, c.orders),
    })),
  ]
  const story = preview.data?.story
  return (
    <RecapSection
      title={copy.title}
      help={copy.help}
      bodyClassName="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]"
    >
      <div className="flex flex-col gap-4">
        <SelectField
          id="recap-preview-customer"
          label={copy.customer}
          value={customerId}
          options={options}
          onChange={setCustomerId}
          help={copy.onlyYou}
        />
        {customerId ? null : (
          <div className="flex flex-col gap-2">
            <p className="text-body font-medium text-ink-strong">{copy.type}</p>
            <RadioGroup
              aria-label={copy.type}
              value={kind}
              onValueChange={(v) => setKind(v === 'one' ? 'one' : 'full')}
            >
              <RadioOption id="recap-type-full" value="full" label={copy.full} />
              <RadioOption id="recap-type-one" value="one" label={copy.one} />
            </RadioGroup>
          </div>
        )}
        {preview.data?.sample ? (
          <p className="text-caption text-muted-foreground">{copy.sample}</p>
        ) : null}
        {preview.failed ? <p className="text-caption text-destructive">{copy.failed}</p> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {story ? (
            story.slides.map((s) => (
              <PreviewThumb
                key={s.id}
                slide={s}
                label={copy.slideNames[s.id]}
                firstName={story.firstName}
              />
            ))
          ) : (
            <p className="text-caption text-muted-foreground">{copy.loading}</p>
          )}
        </div>
        {story ? (
          <p className="text-caption text-muted-foreground">{copy.slides(story.slides.length)}</p>
        ) : null}
      </div>
    </RecapSection>
  )
}
