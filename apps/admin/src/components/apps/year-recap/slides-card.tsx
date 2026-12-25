'use client'

import type { YearRecapSettings } from '@commerce/core/recap'
import SwitchRow from '@/components/fields/switch-row'
import { yearRecapContent } from '@/data/year-recap'
import { useCopy } from '@/hooks/use-copy'
import RecapSection from './recap-section'

type SlidesCardProps = {
  value: YearRecapSettings
  onChange: (patch: Partial<YearRecapSettings>) => void
}

const ROWS = [
  { key: 'showRank', label: 'rank', help: 'rankHelp' },
  { key: 'showSaved', label: 'saved', help: 'savedHelp' },
  { key: 'shareFirstName', label: 'firstName', help: 'firstNameHelp' },
] as const

/** "Slides": the rank and money-saved slides, and the first name on share cards. */
export default function SlidesCard({ value, onChange }: SlidesCardProps) {
  // Hooks
  const { slides: copy } = useCopy(yearRecapContent)

  // Render logic
  return (
    <RecapSection title={copy.title} help={copy.help}>
      {ROWS.map((r) => (
        <SwitchRow
          key={r.key}
          id={`recap-${r.key}`}
          divided
          label={copy[r.label]}
          description={copy[r.help]}
          checked={value[r.key]}
          onChange={(on) => onChange({ [r.key]: on })}
        />
      ))}
    </RecapSection>
  )
}
