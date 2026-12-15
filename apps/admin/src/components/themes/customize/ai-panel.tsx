'use client'

import { pageContextFor } from '@commerce/ai/client'
import { AiIcon, editorGlyphs, Plus, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useGetPuck } from '@puckeditor/core'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import AssistantComposer from '@/components/assistant/assistant-composer'
import AssistantTurnView from '@/components/assistant/assistant-turn'
import Link from '@/components/layout/link'
import { customizeContent } from '@/data/customize'
import { useAssistant } from '@/hooks/use-assistant'
import { useCopy, useLocale } from '@/hooks/use-copy'
import type { CustomizeDoc } from '@/lib/customize-doc'
import { useCustomizePuck } from '@/lib/customize-puck'
import { useImportedTheme } from '@/lib/customize-theme-context'
import { routes } from '@/lib/routes'
import { buildThemeOutline, type OutlineComponent } from '@/lib/theme-outline'
import PanelTitle from './panel-title'
import SectionProposer from './section-proposer'
import ThemeEditCard from './theme-edit-card'

/** A suggestion row (frame 25): a plain line with a small grey icon, no box. */
const SUGGESTION =
  'flex min-h-9 w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-caption text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none'

type AskAiTarget = { blockId: string; label: string; ask?: string | undefined }

type AiPanelProps = {
  /** The active store, so this conversation is the one the admin's AI bar keeps for it. */
  storeId: string | null
  /** AI is set up, on for the store, and this member may use the assistant. */
  enabled: boolean
  /** The template being edited ("Home page"), for "Build a section" and the page outline. */
  page: string
  /** The theme open in the editor: its name, and whether it is the store's live theme. */
  theme: { name: string; live: boolean }
  /** The block the canvas toolbar's Ask AI aimed at (it is the selected block). */
  target?: AskAiTarget | null | undefined
}

/**
 * The rail's AI tab (Figma 385:4119 "AI · idle"): "Build with AI" with New chat, the admin's AI
 * assistant (the same conversation as its ⌘J bar) inside the editor, with suggestions about the
 * page being edited and the prompt box at the foot. Each message carries an outline of the open
 * page (`lib/theme-outline.ts`), so it answers about the sections on screen and drafts page
 * edits as cards the merchant applies here; its store tools still work with approval.
 * "Build a section" above it proposes one library section, which goes on the canvas only when
 * the merchant adds it. Without AI it says where to turn it on.
 */
export default function AiPanel({ storeId, enabled, page, theme, target }: AiPanelProps) {
  // Hooks
  const copy = useCopy(customizeContent.ai)
  const rail = useCopy(customizeContent.rail)
  const pathname = usePathname()
  const locale = useLocale()
  const assistant = useAssistant(storeId)
  const getPuck = useGetPuck()
  const selectedId = useCustomizePuck((s) => s.selectedItem?.props.id)
  const imported = useImportedTheme()
  const scroller = useRef<HTMLDivElement>(null)
  // The last request whose quick ask went out, so each Rewrite click sends once.
  const asked = useRef<AskAiTarget | null>(null)
  // "Build a section" opens its describe box in place of its row.
  const [building, setBuilding] = useState(false)
  // The × on "Asking about" sets this block aside until another one is aimed at.
  const [setAside, setSetAside] = useState<string | null>(null)
  // The canvas text bar's Rewrite (frame 41) arrives with its ask: send it straight away.
  useEffect(() => {
    if (!enabled || !target?.ask || asked.current === target) return
    asked.current = target
    handleSend(copy.target.prompt(target.ask, target.label))
  })
  // Keep the newest answer in view while it streams.
  useEffect(() => {
    if (!assistant.turns.length) return
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [assistant.turns])

  // Helpers
  /** The open page as it is on screen now, unsaved edits included. */
  const outline = () => {
    const puck = getPuck()
    const selected = puck.selectedItem?.props.id
    return buildThemeOutline({
      doc: puck.appState.data as unknown as CustomizeDoc,
      components: puck.config.components as Record<string, OutlineComponent>,
      imported,
      theme: { name: theme.name, published: theme.live },
      templateLabel: page,
      selectedSectionId: typeof selected === 'string' ? selected : null,
    })
  }

  // Event handlers
  const handleSend = (message: string) => {
    const context = pageContextFor(pathname)
    const pageOutline = context.page === 'theme-editor' ? outline() : undefined
    void assistant.send(message, context, locale, pageOutline)
  }

  const handleNewChat = () => {
    setBuilding(false)
    assistant.clear()
  }

  // Early returns
  const head = (
    <PanelTitle
      icon={<AiIcon aria-hidden weight="regular" className="size-4" />}
      title={rail.ai}
      action={
        enabled ? (
          <Button variant="ghost" size="sm" onClick={handleNewChat} disabled={assistant.busy}>
            {copy.newChat}
          </Button>
        ) : null
      }
    />
  )

  if (!enabled) {
    return (
      <>
        {head}
        <div className="flex flex-col items-start gap-3 px-4 pb-6">
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary-soft text-primary">
            <AiIcon aria-hidden weight="regular" className="size-5" />
          </span>
          <p className="text-sm font-semibold text-foreground">{copy.offTitle}</p>
          <p className="text-xs text-muted-foreground">{copy.offBody}</p>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.settings.ai()} target="_blank" />}
          >
            {copy.offAction}
          </Button>
        </div>
      </>
    )
  }

  // Render logic
  // Quick actions only while the block Ask AI aimed at is still the selected one.
  const aimed =
    target && target.blockId === selectedId && target.blockId !== setAside ? target : null
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {head}
      {aimed ? (
        // Frame 25: what the quick asks are about sits on top, under the panel head.
        <div className="flex shrink-0 flex-col gap-2 px-2 pb-3">
          <div className="flex h-7 items-center gap-2 rounded-md bg-muted pr-1 pl-2">
            <editorGlyphs.text aria-hidden className="size-3.5 shrink-0 text-foreground" />
            <p className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
              {copy.target.title(aimed.label)}
            </p>
            <button
              type="button"
              onClick={() => setSetAside(aimed.blockId)}
              aria-label={copy.target.dismiss}
              title={copy.target.dismiss}
              className="flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {copy.target.chips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={assistant.busy}
                onClick={() => handleSend(copy.target.prompt(chip, aimed.label))}
                className="rounded-full border border-border bg-card px-2.5 py-1 text-xs text-foreground transition-colors hover:border-border-strong hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none disabled:opacity-50"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">
        {assistant.turns.length === 0 ? (
          <div className="flex flex-col gap-2 pt-4">
            <AiIcon aria-hidden weight="regular" className="size-4.5 text-foreground" />
            <p className="text-sm leading-5 font-semibold text-foreground">{copy.title}</p>
            {building ? <SectionProposer page={page} /> : null}
            <ul className="flex flex-col">
              {building ? null : (
                <li>
                  <button type="button" onClick={() => setBuilding(true)} className={SUGGESTION}>
                    <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    {copy.builder.title}
                  </button>
                </li>
              )}
              {copy.chips.map((chip) => (
                <li key={chip}>
                  <button type="button" onClick={() => handleSend(chip)} className={SUGGESTION}>
                    <AiIcon
                      aria-hidden
                      weight="regular"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    {chip}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="flex flex-col gap-6">
            {assistant.turns.map((turn) => (
              <AssistantTurnView key={turn.id} turn={turn} onAction={assistant.replaceAction}>
                {(turn.themeEdits ?? []).map((edit) => (
                  <ThemeEditCard
                    key={edit.id}
                    edit={edit}
                    live={theme.live}
                    onStatus={assistant.setThemeEditStatus}
                  />
                ))}
              </AssistantTurnView>
            ))}
          </ol>
        )}
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 px-2 pb-3">
        <AssistantComposer busy={assistant.busy} onSend={handleSend} onStop={assistant.stop} />
        <p className="px-1 text-micro text-muted-foreground">{copy.builder.credits}</p>
      </div>
    </div>
  )
}
