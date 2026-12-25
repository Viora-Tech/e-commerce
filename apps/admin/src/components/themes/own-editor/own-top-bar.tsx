'use client'

import { AiIcon, ArrowLeft, History, Monitor, Redo, Smartphone, Undo } from '@commerce/ui/icons'
import { Badge } from '@commerce/ui/shadcn/badge'
import { Button } from '@commerce/ui/shadcn/button'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import type { ReactNode } from 'react'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import { useEditorValue } from '@/lib/own-editor/use-editor'

type OwnTopBarProps = {
  /** The Themes page, where Exit goes. */
  exitHref: string
  themeName: string
  /** The page picker (the Puck editor's `TemplatePicker`). */
  picker: ReactNode
  device: 'desktop' | 'mobile'
  onDevice: (device: 'desktop' | 'mobile') => void
  /** Unsaved changes on this page (by content, against the last save). */
  changes: number
  saving: boolean
  /** Shown when the theme is not live and the member may publish. */
  onPublish?: (() => void) | undefined
  publishing: boolean
  onSave: () => void
  /** What the right panel shows: the selected part's settings, version history or AI. */
  side: OwnSide
  onSide: (side: OwnSide) => void
}

export type OwnSide = 'inspector' | 'history' | 'ai'

/**
 * The own editor's top bar (Shopify's layout, Figma "Editor sidebars"): Exit and the theme name
 * on the left, the page picker in the middle, then devices, undo / redo, the save state, Save
 * and Publish on the right. Undo and redo read only `canUndo` / `canRedo` from the editor.
 */
export default function OwnTopBar({
  exitHref,
  themeName,
  picker,
  device,
  onDevice,
  changes,
  saving,
  onPublish,
  publishing,
  onSave,
  side,
  onSide,
}: OwnTopBarProps) {
  // Hooks
  const copy = useCopy(ownEditorContent.bar)
  const canUndo = useEditorValue((s) => s.canUndo)
  const canRedo = useEditorValue((s) => s.canRedo)
  const undo = useEditorValue((_, e) => e.undo)
  const redo = useEditorValue((_, e) => e.redo)

  // Render logic
  const dirty = changes > 0
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-card px-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Button variant="ghost" size="sm" render={<a href={exitHref} />} nativeButton={false}>
          <ArrowLeft aria-hidden />
          {copy.exit}
        </Button>
        <span className="truncate text-sm font-medium">{themeName}</span>
        <Badge variant="secondary">{copy.newEditor}</Badge>
      </div>
      <div className="flex min-w-0 items-center">{picker}</div>
      <div className="flex flex-1 items-center justify-end gap-1">
        <ToggleGroup
          value={[device]}
          onValueChange={(v) => {
            const next = v[0]
            if (next === 'desktop' || next === 'mobile') onDevice(next)
          }}
          size="sm"
        >
          <ToggleGroupItem value="desktop" aria-label={copy.desktop} title={copy.desktop}>
            <Monitor aria-hidden />
          </ToggleGroupItem>
          <ToggleGroupItem value="mobile" aria-label={copy.mobile} title={copy.mobile}>
            <Smartphone aria-hidden />
          </ToggleGroupItem>
        </ToggleGroup>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={!canUndo}
          aria-label={copy.undo}
          title={copy.undo}
          onClick={() => undo()}
        >
          <Undo aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={!canRedo}
          aria-label={copy.redo}
          title={copy.redo}
          onClick={() => redo()}
        >
          <Redo aria-hidden />
        </Button>
        <Button
          variant={side === 'ai' ? 'secondary' : 'ghost'}
          size="icon-sm"
          aria-pressed={side === 'ai'}
          aria-label={side === 'ai' ? copy.closeAi : copy.ai}
          title={side === 'ai' ? copy.closeAi : copy.ai}
          onClick={() => onSide(side === 'ai' ? 'inspector' : 'ai')}
        >
          <AiIcon aria-hidden />
        </Button>
        <Button
          variant={side === 'history' ? 'secondary' : 'ghost'}
          size="icon-sm"
          aria-pressed={side === 'history'}
          aria-label={side === 'history' ? copy.closeHistory : copy.history}
          title={side === 'history' ? copy.closeHistory : copy.history}
          onClick={() => onSide(side === 'history' ? 'inspector' : 'history')}
        >
          <History aria-hidden />
        </Button>
        <span className="px-2 text-caption text-muted-foreground" aria-live="polite">
          {dirty ? copy.unsaved : copy.saved}
        </span>
        {onPublish ? (
          <Button variant="outline" size="sm" loading={publishing} onClick={onPublish}>
            {copy.publish}
          </Button>
        ) : null}
        <Button size="sm" disabled={!dirty || saving} loading={saving} onClick={onSave}>
          {copy.save}
        </Button>
      </div>
    </header>
  )
}
