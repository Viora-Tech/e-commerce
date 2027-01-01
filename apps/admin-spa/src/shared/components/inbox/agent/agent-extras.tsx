'use client'

import {
  INBOX_AI_KNOWLEDGE_MAX,
  INBOX_QUESTION_MAX,
  INBOX_QUESTIONS_MAX,
  type InboxAiSettings,
} from '@commerce/core/inbox'
import { Input } from '@commerce/ui/shadcn/input'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { inboxContent } from '@/data/inbox'
import { useCopy } from '@/hooks/use-copy'

type AgentExtrasProps = {
  value: InboxAiSettings
  onChange: (next: InboxAiSettings) => void
}

/**
 * Ours, below Shopify's Capabilities: the store notes the agent reads beyond products and
 * policies, and the question buttons shoppers tap before they write.
 */
export default function AgentExtras({ value, onChange }: AgentExtrasProps) {
  // Hooks
  const copy = useCopy(inboxContent)

  // Render logic
  const a = copy.settings.ai

  return (
    <SettingsCard description={a.usage}>
      <SettingsRow label={a.knowledge.label} description={a.knowledge.help} htmlFor="agent-notes">
        <div className="flex flex-col gap-1">
          <Textarea
            id="agent-notes"
            rows={5}
            maxLength={INBOX_AI_KNOWLEDGE_MAX}
            placeholder={a.knowledge.placeholder}
            value={value.knowledge}
            onChange={(e) => onChange({ ...value, knowledge: e.target.value })}
          />
          <span className="self-end text-caption text-muted-foreground tabular-nums">
            {a.knowledge.count(value.knowledge.length, INBOX_AI_KNOWLEDGE_MAX)}
          </span>
        </div>
      </SettingsRow>
      <SettingsRow label={a.questions.label} description={a.questions.help}>
        <div className="flex flex-col gap-2">
          {Array.from({ length: INBOX_QUESTIONS_MAX }, (_, i) => (
            <Input
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed box per question slot
              key={i}
              aria-label={a.questions.slot(i + 1)}
              maxLength={INBOX_QUESTION_MAX}
              placeholder={i === 0 ? a.questions.placeholder : undefined}
              value={value.questions[i] ?? ''}
              onChange={(e) =>
                onChange({
                  ...value,
                  questions: Array.from({ length: INBOX_QUESTIONS_MAX }, (_, j) =>
                    j === i ? e.target.value : (value.questions[j] ?? ''),
                  ),
                })
              }
            />
          ))}
        </div>
      </SettingsRow>
    </SettingsCard>
  )
}
