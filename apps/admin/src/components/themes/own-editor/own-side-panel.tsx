'use client'

import { lazyPart } from '@/lib/lazy-part'

import type { AskAiTarget } from '../customize/ai-panel'
import type { ThemeItem } from '../theme-types'
import OwnInspector from './own-inspector'
import type { OwnSide } from './own-top-bar'

// Opened from the top bar: loaded on first open.
const AiPanel = lazyPart(() => import('../customize/ai-panel'))
const VersionHistoryPanel = lazyPart(() => import('../customize/version-history-panel'))

type OwnSidePanelProps = {
  side: OwnSide
  record: ThemeItem
  /** The open page's name ("Home page"), for the AI's page outline. */
  pageLabel: string
  ai: { storeId: string | null; enabled: boolean }
  me: string
  dirty: boolean
  onRestored: () => void
  /** The block the canvas toolbar's "Ask for changes" aimed at. */
  aiTarget: AskAiTarget | null
}

/**
 * The own editor's right panel: the selected part's settings, or Version history, or Build with
 * AI (the Puck editor's panels, reading the page through `SelectedBlockApiContext`).
 */
export default function OwnSidePanel({
  side,
  record,
  pageLabel,
  ai,
  me,
  dirty,
  onRestored,
  aiTarget,
}: OwnSidePanelProps) {
  // Render logic
  const theme = { id: record.id, name: record.name, live: record.role === 'main' }
  if (side === 'inspector') return <OwnInspector className="w-80 shrink-0 border-l bg-card" />
  return (
    <div className="flex w-80 shrink-0 flex-col overflow-y-auto border-l bg-card">
      {side === 'history' ? (
        <VersionHistoryPanel theme={theme} me={me} dirty={dirty} onRestored={onRestored} />
      ) : (
        <AiPanel
          storeId={ai.storeId}
          enabled={ai.enabled}
          page={pageLabel}
          theme={theme}
          target={aiTarget}
        />
      )}
    </div>
  )
}
