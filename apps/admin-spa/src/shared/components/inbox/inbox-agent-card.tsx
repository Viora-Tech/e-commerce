'use client'

import type { InboxAiSettings } from '@commerce/core/inbox'
import { permissions } from '@commerce/core/permissions'
import { InfoIcon, UserCog } from '@commerce/ui/icons'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import { toast } from 'sonner'
import { inboxHomeContent } from '@/data/inbox-home'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { useRouter } from '@/lib/navigation'

type InboxAgentCardProps = { ai: InboxAiSettings }

const MODES = ['all', 'away'] as const
type Mode = (typeof MODES)[number]

/**
 * Shopify Inbox home's Agent card: "Assign agent to conversations" with the All conversations /
 * Only when your staff is unavailable picker and the on switch, then the accuracy notice. Both
 * save at once (the AI's `mode`: off, all or away).
 */
export default function InboxAgentCard({ ai }: InboxAgentCardProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(inboxHomeContent.agent)
  const { hasPermission } = usePermissions()
  const [mode, setMode] = useState(ai.mode)
  const [lastOn, setLastOn] = useState<Mode>(ai.mode === 'away' ? 'away' : 'all')
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleSave = async (next: InboxAiSettings['mode']) => {
    const before = mode
    setMode(next)
    if (next !== 'off') setLastOn(next)
    setSaving(true)
    try {
      await api.inbox.settings.save({ ai: { ...ai, mode: next } })
      toast.success(copy.saved)
      router.refresh()
    } catch {
      setMode(before)
      toast.error(copy.failed)
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const canManage = hasPermission(permissions.INBOX_MANAGE)
  const shown: Mode = mode === 'off' ? lastOn : mode

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border surface-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <UserCog aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex-1 text-body text-foreground">{copy.assign}</span>
        <Select
          value={shown}
          disabled={!canManage || saving}
          onValueChange={(v) => {
            const picked = MODES.find((m) => m === v)
            if (!picked) return
            if (mode === 'off') setLastOn(picked)
            else void handleSave(picked)
          }}
        >
          <SelectTrigger size="sm" aria-label={copy.assign} className="w-auto border-0 shadow-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" className="w-auto">
            {MODES.map((m) => (
              <SelectItem key={m} value={m}>
                {copy.modes[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Switch
          aria-label={copy.toggle}
          checked={mode !== 'off'}
          disabled={!canManage || saving}
          onCheckedChange={(on) => handleSave(on ? lastOn : 'off')}
        />
      </div>
      <p className="flex items-start gap-2 rounded-lg bg-info-soft p-3 text-body text-foreground">
        <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
        {copy.notice}
      </p>
    </div>
  )
}
