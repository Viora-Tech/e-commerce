'use client'

import {
  INBOX_TRAINING_CATEGORIES,
  type InboxTrainingCategory,
  type InboxTrainingProgress,
} from '@commerce/core/inbox'
import { permissions } from '@commerce/core/permissions'
import { ChevronDown, FileText, MessageSquare, ShoppingBag, UserCog } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { inboxAgentContent } from '@/data/inbox-agent'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import PracticeCard from './practice-card'
import PracticeProgress from './practice-progress'
import PracticeWrite from './practice-write'

type PracticePageProps = {
  category: InboxTrainingCategory
  progress: InboxTrainingProgress
}

type Scenario = { question: string; responses: readonly [string, string] }

const ICON = { support: MessageSquare, store_policies: FileText, sales: ShoppingBag } as const

/**
 * Inbox › Agent › Practice scenarios, copied from Shopify Inbox (1 Dec 2026): a simulated shopper
 * question with the agent's Response A and Response B (written by the same path that answers
 * shoppers; nothing is sent). Picking one, or writing your own, teaches the agent your voice and
 * moves to the next question; the Training list on the right counts the picks.
 */
export default function PracticePage({ category, progress: initial }: PracticePageProps) {
  // Hooks
  const copy = useCopy(inboxAgentContent)
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [index, setIndex] = useState(0)
  const [furthest, setFurthest] = useState(0)
  const [round, setRound] = useState(0)
  const [scenario, setScenario] = useState<Scenario | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState(initial)
  const [busy, setBusy] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` is Try again: it re-asks.
  useEffect(() => {
    let alive = true
    setScenario(null)
    setError(null)
    api.inbox.training
      .scenario({ category, index })
      .then((s) => {
        if (alive) setScenario({ question: s.question, responses: s.responses })
      })
      .catch((err: unknown) => {
        if (alive) setError(errorText(err, copy.practice.loadFailed))
      })
    return () => {
      alive = false
    }
  }, [category, index, round, copy.practice.loadFailed])

  // Event handlers
  const handleChoose = async (source: 'a' | 'b' | 'written', answer: string) => {
    if (!scenario || answer === '') return false
    setBusy(true)
    try {
      const next = await api.inbox.training.choose({
        category,
        question: scenario.question,
        answer,
        source,
      })
      setProgress(next)
      toast.success(copy.practice.saved)
      setIndex(index + 1)
      setFurthest(Math.max(furthest, index + 1))
      return true
    } catch (err) {
      toast.error(errorText(err, copy.practice.failed))
      return false
    } finally {
      setBusy(false)
    }
  }

  const handleCategory = (next: InboxTrainingCategory) => {
    setIndex(0)
    setFurthest(0)
    router.replace(routes.salesChannels.inboxPractice(next))
  }

  // Render logic
  const p = copy.practice
  const canManage = hasPermission(permissions.INBOX_MANAGE)
  const Icon = ICON[category]

  return (
    <>
      <MarketsTopBar
        section={{ label: copy.title, href: routes.salesChannels.inboxAgent(), icon: UserCog }}
        back={routes.salesChannels.inboxAgent()}
        current={p.title}
      />
      <div className="mx-auto grid w-full max-w-[52rem] gap-8 lg:grid-cols-[minmax(0,1fr)_14rem]">
        <section className="flex min-w-0 flex-col gap-3" aria-labelledby="practice-title">
          <div className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 id="practice-title" className="text-body font-semibold text-ink-strong">
                {p.title}
              </h2>
              <p className="text-body text-muted-foreground">{p.body}</p>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="secondary" size="sm" aria-label={p.category} />}
              >
                <Icon aria-hidden="true" />
                {p.categories[category]}
                <ChevronDown aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto">
                {INBOX_TRAINING_CATEGORIES.map((c) => {
                  const ItemIcon = ICON[c]
                  return (
                    <DropdownMenuItem key={c} onClick={() => handleCategory(c)}>
                      <ItemIcon aria-hidden="true" />
                      {p.categories[c]}
                    </DropdownMenuItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <PracticeCard
            scenario={scenario}
            error={error}
            busy={busy || !canManage}
            onPick={(source, answer) => void handleChoose(source, answer)}
            onRetry={() => setRound(round + 1)}
            footer={
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={index === 0}
                  onClick={() => setIndex(index - 1)}
                >
                  {p.back}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={index >= furthest}
                  onClick={() => setIndex(index + 1)}
                >
                  {p.next}
                </Button>
                <span className="flex-1" />
                <PracticeWrite
                  disabled={scenario === null || busy || !canManage}
                  onSubmit={(answer) => handleChoose('written', answer)}
                />
              </>
            }
          />
        </section>
        <PracticeProgress progress={progress} />
      </div>
    </>
  )
}
