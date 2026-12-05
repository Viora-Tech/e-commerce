'use client'

import { CircleAlert } from '@commerce/ui/icons'
import type { ReactNode } from 'react'
import { assistantContent } from '@/data/assistant'
import type { ActionView, AssistantTurn } from '@/hooks/use-assistant'
import { useCopy } from '@/hooks/use-copy'
import { followUpsFor, sourceLinks, thinkingSteps } from '@/lib/assistant-ui'
import ActionCard from './action-card'
import AnswerFollowUps from './answer-follow-ups'
import AnswerTableCard from './answer-table-card'
import AssistantAnswer from './assistant-answer'
import AssistantLoading from './assistant-loading'
import AssistantQuery from './assistant-query'
import AssistantSources from './assistant-sources'
import AssistantThinking from './assistant-thinking'

type AssistantTurnProps = {
  turn: AssistantTurn
  onAction: (view: ActionView) => void
  /** Cards a host adds after the change cards (the theme editor's page edits). */
  children?: ReactNode
  /** Asks a follow-up as the next message; without it no follow-ups are offered. */
  onFollowUp?: (question: string) => void
  /** Everything asked in this conversation, so a follow-up never repeats a question. */
  asked?: string[]
  /** Another answer is streaming. */
  busy?: boolean
}

/**
 * One message and its answer, laid out like Beautiful UI's Chat (MIT, beautifului.dev): the
 * question as a soft bubble on the right, the reply on the left with its "Checked N things"
 * line, the loader until the first words, the streamed words with source chips, the tables
 * the tools read (#192), any change cards, follow-ups, then "Data used" and "Show query".
 */
export default function AssistantTurnView({
  turn,
  onAction,
  children,
  onFollowUp,
  asked = [],
  busy = false,
}: AssistantTurnProps) {
  // Hooks
  const copy = useCopy(assistantContent)

  // Render logic
  const running = turn.sources.find((s) => s.status === 'running')
  const waiting =
    turn.status === 'streaming' && !turn.answer && !turn.actions.length && !turn.themeEdits?.length
  const status = running
    ? copy.panel.checking(copy.tools[running.tool] ?? running.tool)
    : copy.panel.thinking
  const tables = turn.sources.filter((s) => s.status === 'done' && s.table)
  const steps = thinkingSteps(turn.sources, copy.thinking.steps, copy.thinking.fallback)
  const used = turn.sources.filter((s) => s.status === 'done').map((s) => s.tool)
  const streaming = turn.status === 'streaming'
  const links = streaming ? [] : sourceLinks(used, copy.links)
  const followUps =
    onFollowUp && turn.status === 'done' && turn.answer
      ? followUpsFor(used, copy.followUps.byTool, [...asked, turn.message])
      : []

  return (
    <li className="flex flex-col gap-2.5">
      <div className="flex justify-end pl-14">
        <p className="rounded-xl bg-muted px-3 py-1.5 text-body leading-snug whitespace-pre-wrap text-ink-strong animate-in fade-in slide-in-from-bottom-2 duration-300 motion-reduce:slide-in-from-bottom-0">
          {turn.message}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3" aria-live="polite">
        <AssistantThinking steps={steps} working={streaming} answered={Boolean(turn.answer)} />
        {waiting ? <AssistantLoading label={status} /> : null}
        {turn.answer ? (
          <AssistantAnswer text={turn.answer} streaming={streaming} links={links} />
        ) : null}
        {tables.map((source) =>
          source.table ? (
            <AnswerTableCard
              key={source.id}
              table={source.table}
              tool={source.tool}
              question={turn.message}
            />
          ) : null,
        )}
        {turn.actions.map((action) => (
          <ActionCard key={action.id} action={action} onChange={onAction} />
        ))}
        {children}
        {turn.status === 'error' ? (
          <p className="flex items-center gap-2 text-body text-destructive">
            <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
            {turn.error ?? copy.panel.failed}
          </p>
        ) : null}
        {turn.status === 'stopped' ? (
          <p className="text-caption text-muted-foreground">{copy.panel.stopped}</p>
        ) : null}
        {onFollowUp ? (
          <AnswerFollowUps questions={followUps} onPick={onFollowUp} disabled={busy} />
        ) : null}
        {turn.status !== 'streaming' ? (
          <div className="flex flex-col gap-2">
            <AssistantSources sources={turn.sources} />
            <AssistantQuery sources={turn.sources} />
          </div>
        ) : null}
      </div>
    </li>
  )
}
