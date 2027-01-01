'use client'

import { INBOX_AI_VOICE_MAX } from '@commerce/core/inbox'
import { CheckIcon, ChevronDown } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import StatusChip from '@/components/layout/status-chip'
import { inboxAgentContent } from '@/data/inbox-agent'
import { useCopy } from '@/hooks/use-copy'

type AgentPersonaCardProps = {
  value: string
  onChange: (next: string) => void
}

/**
 * Shopify Inbox › Agent › Persona: the persona picker ("Default", Active) over a tall box with
 * the persona's text: role, voice and tone, what to do and avoid. Ours is the AI's brand voice.
 */
export default function AgentPersonaCard({ value, onChange }: AgentPersonaCardProps) {
  // Hooks
  const copy = useCopy(inboxAgentContent.persona)

  // Render logic
  return (
    <section className="flex flex-col gap-2" aria-labelledby="agent-persona">
      <h2
        id="agent-persona"
        className="min-h-8 content-center text-body font-semibold text-ink-strong"
      >
        {copy.title}
      </h2>
      <div className="flex flex-col gap-2 rounded-xl border border-border surface-card p-2.5">
        <div className="flex items-center">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="sm" aria-label={copy.picker} />}
            >
              {copy.name}
              <ChevronDown aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto">
              <DropdownMenuItem className="items-start gap-2">
                <CheckIcon aria-hidden="true" className="mt-0.5 size-4" />
                <span className="flex flex-col">
                  <span className="flex items-center gap-2 font-medium">
                    {copy.name}
                    <StatusChip tone="success">{copy.active}</StatusChip>
                  </span>
                  <span className="text-caption text-muted-foreground">{copy.line}</span>
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Textarea
          aria-label={copy.label}
          rows={12}
          maxLength={INBOX_AI_VOICE_MAX}
          placeholder={copy.placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="max-h-[40rem] min-h-[16rem] resize-y border-0 bg-muted"
        />
        <span className="self-end px-1 text-caption text-muted-foreground tabular-nums">
          {copy.count(value.length, INBOX_AI_VOICE_MAX)}
        </span>
      </div>
    </section>
  )
}
