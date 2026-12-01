'use client'

import { AUTOPILOT_GOALS, type AutopilotGoal } from '@commerce/core/marketing'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Label } from '@commerce/ui/shadcn/label'
import { useState } from 'react'
import { growthAutopilotContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'

type AutopilotGoalsFieldProps = {
  value: AutopilotGoal[]
  /** Resolves once saved; the caller closes the popover. */
  onSave: (next: AutopilotGoal[]) => Promise<void>
}

/** The editor behind the Goals pill: what Autopilot works towards, each with its line. */
export default function AutopilotGoalsField({ value, onSave }: AutopilotGoalsFieldProps) {
  // Hooks
  const copy = useCopy(growthAutopilotContent.settings)
  const [goals, setGoals] = useState<AutopilotGoal[]>(value)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleGoal = (goal: AutopilotGoal, on: boolean) => {
    setGoals((current) =>
      on
        ? AUTOPILOT_GOALS.filter((g) => g === goal || current.includes(g))
        : current.filter((g) => g !== goal),
    )
  }

  const handleSave = async () => {
    setBusy(true)
    try {
      await onSave(goals)
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  return (
    <>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-body-strong text-foreground">{copy.goalsLabel}</legend>
        {AUTOPILOT_GOALS.map((goal) => (
          <Label key={goal} className="flex items-start gap-3 font-normal">
            <Checkbox
              className="mt-0.5"
              checked={goals.includes(goal)}
              onCheckedChange={(on) => handleGoal(goal, Boolean(on))}
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-body-strong text-foreground">{copy.goals[goal].label}</span>
              <span className="text-caption text-muted-foreground">{copy.goals[goal].body}</span>
            </span>
          </Label>
        ))}
      </fieldset>
      <Button size="sm" className="self-end" loading={busy} onClick={() => void handleSave()}>
        {copy.save}
      </Button>
    </>
  )
}
