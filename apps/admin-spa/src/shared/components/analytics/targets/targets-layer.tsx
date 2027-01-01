'use client'

import TargetEditor from './target-editor'
import TargetSuggestionsDialog from './target-suggestions-dialog'
import type { TargetsState } from './use-targets'

type TargetsLayerProps = {
  targets: TargetsState
}

/** The Create (Edit) target page and the Suggested targets dialog, opened from the dashboard. */
export default function TargetsLayer({ targets }: TargetsLayerProps) {
  // Render logic
  const { seed, setSeed, suggesting, setSuggesting, reload } = targets

  return (
    <>
      <TargetSuggestionsDialog
        open={suggesting}
        onOpenChange={setSuggesting}
        onUse={(s) => {
          setSuggesting(false)
          setSeed({
            kind: 'new',
            metric: s.metric,
            targetValue: s.targetValue,
            month: s.period.start.slice(0, 7),
          })
        }}
      />
      {seed ? (
        <TargetEditor
          key={seed.kind === 'edit' ? seed.target.id : 'new'}
          seed={seed}
          onClose={() => setSeed(null)}
          onSaved={() => {
            setSeed(null)
            reload()
          }}
        />
      ) : null}
    </>
  )
}
