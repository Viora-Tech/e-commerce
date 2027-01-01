'use client'

import type { KnowledgeOverview } from '@commerce/core'
import {
  KNOWLEDGE_FACTS,
  KNOWLEDGE_GROUPS,
  type KnowledgeKey,
  type KnowledgeValueInput,
} from '@commerce/core/agent-knowledge'
import { AgenticSales, AiIcon, RefreshCw, Search } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { toast } from 'sonner'
import EmptyState from '@/components/layout/empty-state'
import PageBody from '@/components/layout/page-body'
import RelativeTime from '@/components/layout/relative-time'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { agentKnowledgeContent } from '@/data/agent-knowledge'
import { agenticHomeContent } from '@/data/agentic-home'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import KnowledgeGroup from './knowledge-group'
import KnowledgePolicies from './knowledge-policies'
import KnowledgeTabs from './knowledge-tabs'

type KnowledgePageProps = { data: KnowledgeOverview }

/**
 * Agentic › Knowledge base, copied from Shopify's: the slim "‹ Agentic / Knowledge base" bar with
 * "What is this?", each category's name and Publish all above its card, missing facts as
 * "+ name" chips; on the right a search box, Status (published facts and Request rescan) and the
 * policies agents read.
 */
export default function KnowledgePage({ data: initial }: KnowledgePageProps) {
  // Hooks
  const copy = useCopy(agentKnowledgeContent)
  const home = useCopy(agenticHomeContent)
  const [data, setData] = useState(initial)
  const [busy, setBusy] = useState<'scan' | KnowledgeKey | 'group' | null>(null)
  const [adding, setAdding] = useState<KnowledgeKey | null>(null)
  const [query, setQuery] = useState('')

  // Event handlers
  const handleScan = async () => {
    setBusy('scan')
    try {
      setData(await api.salesChannels.knowledgeScan())
      toast.success(copy.scanned)
    } catch {
      toast.error(copy.scanFailed)
    } finally {
      setBusy(null)
    }
  }
  const handleSave = async (key: KnowledgeKey, value: KnowledgeValueInput) => {
    setBusy(key)
    try {
      setData(await api.salesChannels.knowledgeSave({ key, value }))
      toast.success(copy.saved)
      return true
    } catch {
      toast.error(copy.saveFailed)
      return false
    } finally {
      setBusy(null)
    }
  }
  const handlePublish = async (keys: KnowledgeKey[], published: boolean) => {
    if (keys.length === 0) return
    setBusy(keys.length === 1 ? (keys[0] as KnowledgeKey) : 'group')
    try {
      setData(await api.salesChannels.knowledgePublish({ keys, published }))
    } catch {
      toast.error(copy.saveFailed)
    } finally {
      setBusy(null)
    }
  }

  // Render logic
  const hasFacts = data.counts.total > 0
  const words = query.trim().toLowerCase()
  const scanLabel = busy === 'scan' ? copy.scanning : hasFacts ? copy.requestRescan : copy.scan

  return (
    <PageBody>
      {/* The bar runs as wide as the content under it (owner, 1 Dec 2026: try it). */}
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-4">
        <MarketsTopBar
          section={{
            label: home.section,
            href: routes.salesChannels.agentic(),
            icon: AgenticSales,
          }}
          back={routes.salesChannels.agentic()}
          current={copy.title}
          actions={
            <Popover>
              <PopoverTrigger render={<Button variant="secondary" size="sm" />}>
                {copy.whatIsThis}
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 gap-2 p-4">
                <p className="text-body text-foreground">{copy.subtitle}</p>
                <p className="text-body font-semibold text-ink-strong">{copy.whereHeading}</p>
                <ul className="flex list-disc flex-col gap-1 pl-4 text-caption text-muted-foreground">
                  {copy.where.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </PopoverContent>
            </Popover>
          }
        />
        <KnowledgeTabs current="facts" />
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="flex min-w-0 flex-col gap-6">
            {hasFacts ? (
              KNOWLEDGE_GROUPS.map((group) => (
                <KnowledgeGroup
                  key={group}
                  group={group}
                  defs={KNOWLEDGE_FACTS.filter((f) => f.group === group)}
                  facts={data.facts}
                  query={words}
                  busy={busy !== null}
                  adding={adding}
                  onAdd={setAdding}
                  onSave={handleSave}
                  onPublish={handlePublish}
                />
              ))
            ) : (
              <EmptyState
                variant="page"
                icon={AiIcon}
                heading={copy.emptyHeading}
                body={copy.emptyBody}
                action={
                  <Button disabled={busy !== null} onClick={handleScan}>
                    {busy === 'scan' ? <RefreshCw className="animate-spin" /> : <AiIcon />}
                    {scanLabel}
                  </Button>
                }
              />
            )}
          </div>
          <aside className="flex flex-col gap-5">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                aria-label={copy.search}
                placeholder={copy.search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-8"
              />
            </div>
            <section className="flex flex-col gap-2" aria-labelledby="knowledge-status">
              <h2 id="knowledge-status" className="text-body font-semibold text-ink-strong">
                {copy.status}
              </h2>
              <div className="flex items-center justify-between gap-3 text-body">
                <span className="text-foreground">{copy.publishedFacts}</span>
                <span className="text-muted-foreground tabular-nums">
                  {copy.publishedOf(data.counts.published, data.counts.total)}
                </span>
              </div>
            </section>
            <KnowledgePolicies policies={data.policies} />
            <hr className="border-border" />
            <section className="flex flex-col gap-2">
              <p className="text-caption text-muted-foreground">
                {data.scannedAt ? (
                  <>
                    {copy.lastScanned} <RelativeTime value={data.scannedAt} />
                  </>
                ) : (
                  copy.neverScanned
                )}
              </p>
              {hasFacts ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  disabled={busy !== null}
                  onClick={handleScan}
                >
                  {busy === 'scan' ? <RefreshCw className="animate-spin" /> : null}
                  {scanLabel}
                </Button>
              ) : null}
              <p className="text-caption text-muted-foreground">{copy.scanNote}</p>
            </section>
          </aside>
        </div>
      </div>
    </PageBody>
  )
}
